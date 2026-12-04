import asyncio
import base64
import email.utils
from email.mime.image import MIMEImage
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from pathlib import Path
import random
import re
import smtplib
import socket
import ssl
import traceback
from datetime import datetime, timezone, timedelta
from typing import Dict, Any, List, Optional, Tuple
import uuid
from bson import ObjectId

from app.core.logger import logger
from app.core.security_crypto import decrypt_string
from app.services.email_ai.tracking_utils import (
    apply_email_tracking,
    build_message_id,
    build_unsubscribe_url,
    generate_tracking_id,
    get_tracking_base_url,
)
from app.services.email_ai.deliverability import (
    classify_smtp_error,
    record_email_event,
    record_email_audit_log,
    redact_secrets,
)
from app.services.ws_manager import ws_manager
from app.services.worker_manager import shutdown_event

_UPLOAD_DIR = Path(__file__).resolve().parents[3] / "uploads"

# Terminal states that mark a queue job as finished (no further retries/processing).
TERMINAL_STATUSES = ("Delivered", "Failed", "Skipped", "Cancelled")
# Transient states that indicate a worker is actively handling a job.
ACTIVE_STATUSES = ("Preparing", "Connecting", "Sending")


class EmailAIQueueWorker:
    def __init__(self, db, batch_size=5, concurrency=2):
        self.db = db
        self.batch_size = batch_size
        self.concurrency = concurrency
        self.is_running = False
        self._tasks: List[asyncio.Task] = []

    async def start(self):
        if self.is_running:
            return
        self.is_running = True

        # Spawn independent background workers
        self._tasks = [
            asyncio.create_task(self._campaign_worker(), name="EmailAI-CampaignWorker"),
            asyncio.create_task(self._smtp_worker(), name="EmailAI-SmtpWorker"),
            asyncio.create_task(self._retry_worker(), name="EmailAI-RetryWorker"),
            asyncio.create_task(self._recovery_worker(), name="EmailAI-RecoveryWorker")
        ]
        logger.info("EmailAIQueueWorker started with Campaign, SMTP, Retry, and Recovery sub-workers.")

    def stop(self):
        self.is_running = False
        for task in self._tasks:
            task.cancel()
        self._tasks.clear()
        logger.info("EmailAIQueueWorker stopped.")

    # =========================================================
    # RECOVERY WORKER
    # =========================================================
    async def _recovery_worker(self):
        """Runs once on startup to reset orphaned jobs and repair interrupted campaigns."""
        try:
            result = await self.db["email_ai_queue"].update_many(
                {"status": {"$in": list(ACTIVE_STATUSES)}},
                {"$set": {"status": "Pending", "updated_at": datetime.now(timezone.utc)}}
            )
            if result.modified_count > 0:
                logger.info(f"[EmailAI-RecoveryWorker] Recovered {result.modified_count} stuck email jobs.")

            # Repair campaigns that finished while the server was offline.
            await self._recover_finished_campaigns()
        except asyncio.CancelledError:
            pass
        except Exception as e:
            logger.error(f"[EmailAI-RecoveryWorker] Error: {e}")

    async def _recover_finished_campaigns(self):
        """Mark RUNNING campaigns whose queue is fully terminal as COMPLETED (startup repair)."""
        active_campaigns = self.db["email_ai_campaigns"].find({"status": "RUNNING"})
        async for campaign in active_campaigns:
            campaign_id = str(campaign["_id"])
            if await self._is_campaign_finished(campaign_id):
                await self._mark_campaign_completed(campaign_id)

    async def _is_campaign_finished(self, campaign_id: str) -> bool:
        total = await self.db["email_ai_queue"].count_documents({"campaign_id": campaign_id})
        if total == 0:
            return False
        terminal = await self.db["email_ai_queue"].count_documents(
            {"campaign_id": campaign_id, "status": {"$in": list(TERMINAL_STATUSES)}}
        )
        return terminal >= total

    # =========================================================
    # CAMPAIGN WORKER (Generates Queue)
    # =========================================================
    async def _campaign_worker(self):
        """Scans for QUEUED campaigns and expands them into individual queue jobs.

        - Idempotent: never regenerates jobs that already exist for a campaign.
        - Schedule-aware: "Later" campaigns stay QUEUED until start_time.
        - Supports multiple QUEUED campaigns per poll cycle.
        """
        while self.is_running and not shutdown_event.is_set():
            try:
                now = datetime.now(timezone.utc)
                campaigns = await self.db["email_ai_campaigns"].find({"status": "QUEUED"}).to_list(50)

                for campaign in campaigns:
                    campaign_id = str(campaign["_id"])
                    schedule = campaign.get("schedule", {})

                    # Do not start scheduled campaigns before their start time.
                    if schedule.get("type") == "Later" and schedule.get("start_time"):
                        try:
                            start_time = self._coerce_aware_utc(schedule["start_time"])
                            if start_time > now:
                                logger.info(f"[EmailAI-CampaignWorker] Campaign {campaign_id} scheduled for {start_time.isoformat()}; waiting.")
                                continue
                        except Exception as e:
                            logger.warning(f"[EmailAI-CampaignWorker] Campaign {campaign_id} has unparseable schedule: {e}")

                    # Idempotency guard: queue already generated (e.g. after a restart).
                    existing = await self.db["email_ai_queue"].count_documents({"campaign_id": campaign_id})
                    if existing > 0:
                        logger.info(f"[EmailAI-CampaignWorker] Queue already has {existing} jobs for campaign {campaign_id}; skipping generation.")
                        await self._activate_campaign(campaign_id)
                        continue

                    logger.info(f"[EmailAI-CampaignWorker] Preparing queue for campaign {campaign_id}")

                    target_leads = campaign.get("target_leads", [])
                    rules = campaign.get("rules", {})

                    # Determine next_run based on schedule
                    next_run = None
                    if schedule.get("type") == "Later" and schedule.get("start_time"):
                        try:
                            next_run = self._coerce_aware_utc(schedule["start_time"])
                        except Exception:
                            next_run = None

                    jobs = []
                    for lead_id in target_leads:
                        if not ObjectId.is_valid(str(lead_id)):
                            logger.warning(f"[EmailAI-CampaignWorker] Skipping invalid lead id {lead_id} for campaign {campaign_id}")
                            continue
                        job = {
                            "campaign_id": campaign_id,
                            "lead_id": lead_id,
                            "user_id": str(campaign.get("user_id")) if campaign.get("user_id") else None,
                            "smtp_id": campaign.get("smtp_id"),
                            "template_id": campaign.get("template_id"),
                            "status": "Pending",
                            "retries": 0,
                            "max_retries": rules.get("retry_count", 2),
                            "next_run": next_run,
                            "logs": [],
                            "created_at": datetime.now(timezone.utc),
                            "updated_at": datetime.now(timezone.utc)
                        }
                        jobs.append(job)

                    if jobs:
                        await self.db["email_ai_queue"].insert_many(jobs)
                        logger.info(f"[EmailAI-CampaignWorker] Generated {len(jobs)} jobs for campaign {campaign_id}.")

                    await self._activate_campaign(campaign_id)

                    # Nothing to process (no valid leads) -> complete immediately.
                    if not jobs:
                        logger.warning(f"[EmailAI-CampaignWorker] No valid leads for campaign {campaign_id}; marking COMPLETED.")
                        now_utc = datetime.now(timezone.utc)
                        await self.db["email_ai_campaigns"].update_one(
                            {"_id": campaign["_id"]},
                            {
                                "$set": {
                                    "status": "COMPLETED",
                                    "completed_at": now_utc,
                                    "updated_at": now_utc,
                                    "stats": {"sent": 0, "failed": 0, "skipped": 0, "queued": 0},
                                }
                            }
                        )
                        await self._broadcast_campaign_event(campaign_id, "COMPLETED", {"sent": 0, "failed": 0, "skipped": 0})

                await asyncio.sleep(5)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"[EmailAI-CampaignWorker] Error: {e}\n{traceback.format_exc()}")
                await asyncio.sleep(5)

    async def _activate_campaign(self, campaign_id: str):
        """Transition a QUEUED campaign to RUNNING."""
        now = datetime.now(timezone.utc)
        updated = await self.db["email_ai_campaigns"].find_one_and_update(
            {"_id": ObjectId(campaign_id), "status": "QUEUED"},
            {"$set": {"status": "RUNNING", "started_at": now, "updated_at": now}},
            return_document=True,
        )
        if updated:
            logger.info(f"[EmailAI-CampaignWorker] Campaign {campaign_id} status set to RUNNING.")
            await self._broadcast_campaign_event(campaign_id, "RUNNING", {"message": "Campaign started"})
            uid_str = str(updated.get("user_id") or "")
            if uid_str:
                await record_email_audit_log(
                    self.db,
                    user_id=uid_str,
                    action="CAMPAIGN_STARTED",
                    resource_type="campaign",
                    resource_id=str(campaign_id),
                    details={"name": updated.get("name") or (updated.get("info") or {}).get("name")},
                    performed_by="campaign_worker",
                )

    # =========================================================
    # SMTP WORKER (Executes Queue)
    # =========================================================
    async def _smtp_worker(self):
        """Pulls Pending/Waiting jobs from RUNNING campaigns, renders templates, and sends emails."""
        while self.is_running and not shutdown_event.is_set():
            try:
                now = datetime.now(timezone.utc)
                query = {
                    "status": {"$in": ["Pending", "Waiting"]},
                    "$or": [
                        {"next_run": None},
                        {"next_run": {"$lte": now}}
                    ]
                }

                jobs = await self.db["email_ai_queue"].find(query).limit(self.concurrency).to_list(self.concurrency)
                if not jobs:
                    await asyncio.sleep(3)
                    continue

                # Only process jobs belonging to campaigns that are currently RUNNING.
                eligible = []
                for job in jobs:
                    try:
                        campaign = await self.db["email_ai_campaigns"].find_one(
                            {"_id": ObjectId(job["campaign_id"])}, {"status": 1}
                        )
                    except Exception:
                        campaign = None
                    if campaign and campaign.get("status") == "RUNNING":
                        eligible.append(job)

                if not eligible:
                    await asyncio.sleep(1)
                    continue

                tasks = [self._process_job(job) for job in eligible]
                await asyncio.gather(*tasks, return_exceptions=True)

            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"[EmailAI-SmtpWorker] Error: {e}\n{traceback.format_exc()}")
                await asyncio.sleep(5)

    async def _process_job(self, job: Dict[str, Any]):
        job_id = job["_id"]
        campaign_id = job["campaign_id"]
        lead_id = job["lead_id"]

        # 1. Lock job (Prevent double processing)
        result = await self.db["email_ai_queue"].update_one(
            {"_id": job_id, "status": {"$in": ["Pending", "Waiting"]}},
            {"$set": {"status": "Preparing", "updated_at": datetime.now(timezone.utc)}}
        )
        if result.modified_count == 0:
            return  # Someone else grabbed it

        # Check parent campaign status. If the campaign is no longer RUNNING
        # (paused/cancelled), release the job back to Pending so a later resume
        # can pick it up. Only CANCELLED campaigns are finalized as Skipped.
        campaign = await self.db["email_ai_campaigns"].find_one({"_id": ObjectId(campaign_id)})
        if not campaign:
            await self._finalize_job(job_id, campaign_id, lead_id, None, "Skipped", "Campaign no longer exists")
            return
        if campaign.get("status") == "CANCELLED":
            await self._finalize_job(job_id, campaign_id, lead_id, None, "Skipped", "Campaign cancelled")
            return
        if campaign.get("status") != "RUNNING":
            await self._release_job(job_id, f"Campaign is {campaign.get('status')}")
            return

        start_time = datetime.now(timezone.utc)
        try:
            # Broadcast Status
            await self._broadcast_status(campaign_id, lead_id, "Preparing")
            logger.info(f"[EmailAI-SmtpWorker] Processing lead {lead_id} for campaign {campaign_id}")

            # 2. Render Template
            template = await self.db["email_ai_templates"].find_one({"_id": ObjectId(job["template_id"])})
            lead = await self.db["leads"].find_one({"_id": ObjectId(lead_id)})

            if not template or not lead:
                await self._finalize_job(job_id, campaign_id, lead_id, start_time, "Failed", "Template or Lead missing")
                return

            target_email = lead.get("email")
            if not target_email or not re.match(r'^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$', target_email):
                await self._finalize_job(job_id, campaign_id, lead_id, start_time, "Failed", "Invalid Email Address")
                return

            uid_str = str(job.get("user_id") or campaign.get("user_id") or "").strip()
            normalized_email = target_email.strip().lower()

            # Check centralized suppression list first (manual blocks, hard bounces, unsubscribes, complaints)
            central_suppressed = await self.db["email_ai_suppression"].find_one({
                "user_id": uid_str,
                "email": normalized_email,
                "is_active": {"$ne": False},
            })
            if central_suppressed:
                reason_code = central_suppressed.get("reason", "suppressed")
                await self._finalize_job(
                    job_id, campaign_id, lead_id, start_time, "Skipped",
                    f"Recipient on suppression list ({reason_code}).", email=target_email
                )
                return

            # Check if lead has already replied, unsubscribed, or bounced (automated suppression)
            # 1. Unsubscribed or Hard Bounced: Suppress globally for this user
            global_suppression = await self.db["email_tracking"].find_one({
                "user_id": uid_str,
                "$or": [
                    {"lead_id": str(lead_id)},
                    {"recipient_email": normalized_email},
                ],
                "$or": [
                    {"unsubscribed": True},
                    {"bounced": True},
                ],
            })
            if global_suppression:
                skip_reason = (
                    "Lead unsubscribed; email suppressed."
                    if global_suppression.get("unsubscribed")
                    else "Lead previously bounced; email suppressed."
                )
                await self._finalize_job(
                    job_id, campaign_id, lead_id, start_time, "Skipped",
                    skip_reason, email=target_email
                )
                return

            # 2. Replied / Followups Paused: ONLY suppress follow-ups for this specific campaign!
            # New campaigns, manual dispatches, or verification tests are never blocked by past replies.
            campaign_suppression = await self.db["email_tracking"].find_one({
                "user_id": uid_str,
                "campaign_id": campaign_id,
                "$or": [
                    {"lead_id": str(lead_id)},
                    {"recipient_email": target_email.strip().lower()},
                ],
                "$or": [
                    {"replied": True},
                    {"followups_paused": True},
                ],
            })
            if campaign_suppression:
                skip_reason = "Lead already replied to this campaign; automated follow-up paused."
                await self._finalize_job(
                    job_id, campaign_id, lead_id, start_time, "Skipped",
                    skip_reason, email=target_email
                )
                return

            subject = self._replace_variables(template.get("subject", ""), lead)
            body_html = self._replace_variables(template.get("body_html", ""), lead)
            body_text = self._replace_variables(template.get("body_text", ""), lead)

            # Generate unique tracking ID & Message-ID, and integrate tracking pixel / click URLs / unsubscribe
            tracking_id = generate_tracking_id(uid_str, campaign_id, str(lead_id), str(job_id))
            message_id = build_message_id(tracking_id)
            public_base = get_tracking_base_url()
            unsub_url = build_unsubscribe_url(tracking_id, base_url=public_base)
            if body_text:
                if "{{unsub_url}}" in body_text:
                    body_text = body_text.replace("{{unsub_url}}", unsub_url)
                elif "/tracking/unsubscribe/" not in body_text.lower() and "unsubscribe" not in body_text.lower():
                    body_text = (
                        f"{body_text.rstrip()}\n\n"
                        f"---\nDon't want to receive future emails? Unsubscribe: {unsub_url}"
                    )
            tracking_cfg = campaign.get("tracking") or {}
            open_tracking = tracking_cfg.get("open_tracking", True)
            click_tracking = tracking_cfg.get("click_tracking", True)

            if body_html:
                html_lower = body_html.lower()
                if (
                    "{{unsub_url}}" not in html_lower
                    and "/tracking/unsubscribe/" not in html_lower
                ):
                    unsub_footer = (
                        '<div style="margin-top:24px;padding-top:12px;border-top:1px solid #e2e8f0;'
                        'font-size:12px;line-height:1.5;color:#64748b;font-family:sans-serif;">'
                        'Don\'t want to receive future emails? '
                        '<a href="{{unsub_url}}" style="color:#475569;text-decoration:underline;">Unsubscribe here</a>.'
                        '</div>'
                    )
                    if "</body>" in html_lower:
                        body_html = re.sub(r"</body>", f"{unsub_footer}</body>", body_html, count=1, flags=re.IGNORECASE)
                    else:
                        body_html = f"{body_html}{unsub_footer}"
                body_html = apply_email_tracking(
                    body_html,
                    tracking_id,
                    open_tracking=open_tracking,
                    click_tracking=click_tracking,
                    base_url=public_base,
                )
            elif body_text and (open_tracking or click_tracking):
                import html as html_lib
                fallback_html = f"<div>{html_lib.escape(body_text).replace(chr(10), '<br/>')}</div>"
                body_html = apply_email_tracking(
                    fallback_html,
                    tracking_id,
                    open_tracking=open_tracking,
                    click_tracking=click_tracking,
                    base_url=public_base,
                )

            logger.info(f"[EmailAI-SmtpWorker] Template rendered for lead {lead_id} (tracking_id={tracking_id})")

            # 3. Get SMTP Profile (Strictly user-scoped isolation)
            smtp_profile = None

            if job.get("smtp_id") and ObjectId.is_valid(str(job["smtp_id"])):
                # Must belong to this user
                query = {"_id": ObjectId(job["smtp_id"]), "is_active": True}
                if uid_str:
                    query["$or"] = [{"user_id": uid_str}, {"user_id": ObjectId(uid_str)}] if ObjectId.is_valid(uid_str) else [{"user_id": uid_str}]
                smtp_profile = await self.db["email_ai_smtp"].find_one(query)
            
            if not smtp_profile and uid_str:
                # Find active profile for this user (or default/priority)
                user_conds = [{"user_id": uid_str}]
                if ObjectId.is_valid(uid_str):
                    user_conds.append({"user_id": ObjectId(uid_str)})
                smtp_profile = await self.db["email_ai_smtp"].find_one(
                    {"$or": user_conds, "is_active": {"$ne": False}},
                    sort=[("is_default", -1), ("priority", 1), ("updated_at", -1)]
                )
            
            # Fallback to Settings / Users if email_ai_smtp doesn't have an active password
            if (not smtp_profile or not smtp_profile.get("password")) and uid_str:
                from app.services.smtp_service import get_user_smtp_config
                cfg = await get_user_smtp_config(self.db, uid_str, decrypt_pwd=True)
                if cfg and cfg.get("smtp_pass"):
                    smtp_profile = {
                        "host": cfg.get("smtp_host", "smtp.gmail.com"),
                        "port": int(cfg.get("smtp_port", 587) or 587),
                        "username": cfg.get("smtp_user"),
                        "password": cfg.get("smtp_pass"),
                        "encryption": cfg.get("smtp_encryption", "TLS"),
                        "from_email": cfg.get("smtp_from_email") or cfg.get("smtp_user"),
                        "from_name": cfg.get("smtp_sender_name", ""),
                        "timeout": 15
                    }

            if not smtp_profile or not smtp_profile.get("password"):
                await self._finalize_job(
                    job_id, campaign_id, lead_id, start_time, "Failed",
                    "No active SMTP configuration or password found for this user. Please enter your SMTP App Password in Settings > Email Automation."
                )
                return

            # 3b. Enforce configured hard hourly/daily sending limits before SMTP delivery
            throttle_info = await self._check_sending_limits(uid_str, campaign, smtp_profile)
            if throttle_info is not None:
                next_run, defer_reason, limit_scope, hourly_sent, daily_sent = throttle_info
                now_defer = datetime.now(timezone.utc)
                await self.db["email_ai_queue"].update_one(
                    {"_id": job_id},
                    {
                        "$set": {
                            "status": "Waiting",
                            "next_run": next_run,
                            "updated_at": now_defer,
                        },
                        "$push": {"logs": defer_reason},
                    },
                )
                await record_email_audit_log(
                    self.db,
                    user_id=uid_str,
                    action="RATE_LIMIT_THROTTLED",
                    resource_type="campaign",
                    resource_id=str(campaign_id),
                    details={
                        "lead_id": str(lead_id),
                        "limit_scope": limit_scope,
                        "hourly_sent": hourly_sent,
                        "daily_sent": daily_sent,
                        "next_run": next_run.isoformat(),
                        "reason": redact_secrets(defer_reason),
                    },
                    performed_by="smtp_worker",
                )
                logger.info(f"[EmailAI-SmtpWorker] Throttled job {job_id}: {defer_reason}")
                return

            # 4. Connect & Send
            await self._update_job_status(job_id, "Connecting")
            await self._broadcast_status(campaign_id, lead_id, "Connecting SMTP", email=target_email)

            # Run blocking SMTP code in executor
            loop = asyncio.get_running_loop()
            await loop.run_in_executor(
                None,
                self._send_email_sync,
                smtp_profile,
                target_email,
                subject,
                body_html,
                body_text,
                message_id,
                unsub_url,
            )

            # Record tracking document & link to queue job
            sent_now = datetime.now(timezone.utc)
            try:
                await self.db["email_tracking"].update_one(
                    {"tracking_id": tracking_id},
                    {
                        "$setOnInsert": {
                            "tracking_id": tracking_id,
                            "message_id": message_id,
                            "user_id": uid_str,
                            "campaign_id": campaign_id,
                            "campaign_name": (campaign.get("info") or {}).get("name") or "Campaign",
                            "lead_id": str(lead_id),
                            "lead_name": lead.get("business_name") or lead.get("name") or "Unknown Lead",
                            "queue_job_id": str(job_id),
                            "recipient_email": target_email.strip().lower(),
                            "subject": subject,
                            "status": "SENT",
                            "sent_at": sent_now,
                            "opened": False,
                            "opened_at": None,
                            "open_count": 0,
                            "clicked": False,
                            "clicked_at": None,
                            "click_count": 0,
                            "clicked_urls": [],
                            "replied": False,
                            "replied_at": None,
                            "reply_subject": None,
                            "reply_snippet": None,
                            "reply_from": None,
                            "reply_message_id": None,
                            "bounced": False,
                            "bounced_at": None,
                            "unsubscribed": False,
                            "unsubscribed_at": None,
                            "last_ip": None,
                            "last_user_agent": None,
                            "event_history": [{
                                "type": "sent",
                                "timestamp": sent_now.isoformat(),
                                "details": f"Sent to {target_email.strip().lower()}",
                            }],
                            "followups_paused": False,
                            "created_at": sent_now,
                            "updated_at": sent_now,
                        }
                    },
                    upsert=True,
                )
                await self.db["email_ai_queue"].update_one(
                    {"_id": job_id},
                    {"$set": {"tracking_id": tracking_id, "message_id": message_id}},
                )
            except Exception as track_err:
                logger.warning(f"[EmailAI-SmtpWorker] Failed to persist tracking record for job {job_id}: {track_err}")

            # 5. Success (SMTP server accepted the message; confirmed delivery requires DSN/webhook)
            await self._finalize_job(
                job_id,
                campaign_id,
                lead_id,
                start_time,
                "Delivered",
                None,
                email=target_email,
                user_id=uid_str,
                tracking_id=tracking_id,
            )
            logger.info(f"[EmailAI-SmtpWorker] Email accepted by SMTP relay for {target_email} (job {job_id})")

            # Apply Throttle Delay for the next jobs in this campaign
            rules = campaign.get("rules", {})
            delay = rules.get("delay_seconds", 120)
            if rules.get("random_delay"):
                delay = delay * random.uniform(0.8, 1.2)
            await self._apply_campaign_throttle(campaign_id, delay)

        except asyncio.CancelledError:
            await self._release_job(job_id, "Worker cancelled mid-send")
            raise
        except Exception as e:
            error_msg = str(redact_secrets(str(e)))
            logger.error(f"[EmailAI-SmtpWorker] Job {job_id} failed: {error_msg}\n{traceback.format_exc()}")

            # 6. Failure
            await self._finalize_job(
                job_id,
                campaign_id,
                lead_id,
                start_time,
                "Failed",
                error_msg,
                email=locals().get("target_email"),
                user_id=locals().get("uid_str"),
            )

    # =========================================================
    # RETRY WORKER
    # =========================================================
    async def _retry_worker(self):
        """Scans for Failed jobs that haven't exceeded max_retries and schedules them."""
        while self.is_running and not shutdown_event.is_set():
            try:
                # Find Failed jobs eligible for retry
                query = {
                    "status": "Failed",
                    "$expr": {"$lt": ["$retries", "$max_retries"]}
                }

                failed_jobs = await self.db["email_ai_queue"].find(query).limit(50).to_list(50)

                for job in failed_jobs:
                    campaign = await self.db["email_ai_campaigns"].find_one(
                        {"_id": ObjectId(job["campaign_id"])},
                        {"status": 1, "rules": 1, "user_id": 1},
                    )
                    if not campaign or campaign.get("status") != "RUNNING":
                        continue

                    uid_for_audit = str(job.get("user_id") or campaign.get("user_id") or "")

                    # Do not retry on permanent errors (hard bounces, policy rejections, missing data)
                    err = job.get("error_message", "")
                    classification = classify_smtp_error(err)
                    if classification["is_permanent"]:
                        # Mark as permanently failed (bump retries to max)
                        await self.db["email_ai_queue"].update_one(
                            {"_id": job["_id"]},
                            {
                                "$set": {"retries": job["max_retries"]},
                                "$push": {"logs": f"Permanent error ({classification['queue_status']}): retries disabled."},
                            }
                        )
                        if uid_for_audit:
                            await record_email_audit_log(
                                self.db,
                                user_id=uid_for_audit,
                                action="RETRY_DISABLED_PERMANENT_ERROR",
                                resource_type="queue_job",
                                resource_id=str(job["_id"]),
                                details={
                                    "campaign_id": str(job.get("campaign_id")),
                                    "lead_id": str(job.get("lead_id")),
                                    "queue_status": classification["queue_status"],
                                    "error": redact_secrets(err),
                                },
                                performed_by="retry_worker",
                            )
                        continue

                    # Calculate exponential backoff (e.g. 5m, 15m, 45m)
                    current_retry = job.get("retries", 0) + 1
                    base_delay = campaign.get("rules", {}).get("retry_delay", 300) if campaign else 300

                    delay_seconds = base_delay * (3 ** (current_retry - 1))
                    next_run = datetime.now(timezone.utc) + timedelta(seconds=delay_seconds)

                    await self.db["email_ai_queue"].update_one(
                        {"_id": job["_id"]},
                        {
                            "$set": {
                                "status": "Waiting",  # Will be picked up by SMTP worker
                                "retries": current_retry,
                                "next_run": next_run,
                                "updated_at": datetime.now(timezone.utc)
                            },
                            "$push": {"logs": f"Retry {current_retry} scheduled for {next_run.isoformat()}"}
                        }
                    )
                    if uid_for_audit:
                        await record_email_audit_log(
                            self.db,
                            user_id=uid_for_audit,
                            action="RETRY_SCHEDULED",
                            resource_type="queue_job",
                            resource_id=str(job["_id"]),
                            details={
                                "campaign_id": str(job.get("campaign_id")),
                                "lead_id": str(job.get("lead_id")),
                                "retry_attempt": current_retry,
                                "delay_seconds": delay_seconds,
                                "next_run": next_run.isoformat(),
                            },
                            performed_by="retry_worker",
                        )
                    logger.info(f"[EmailAI-RetryWorker] Scheduled retry {current_retry} for job {job['_id']} at {next_run}")

                await asyncio.sleep(10)
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.error(f"[EmailAI-RetryWorker] Error: {e}")
                await asyncio.sleep(10)

    # =========================================================
    # HELPERS
    # =========================================================
    @staticmethod
    def _coerce_aware_utc(value: Any) -> datetime:
        """Normalize a schedule datetime (string or naive datetime) to timezone-aware UTC."""
        if isinstance(value, str):
            value = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    def _send_email_sync(
        self,
        smtp_profile: Dict[str, Any],
        to_email: str,
        subject: str,
        html: str,
        text: str,
        message_id: Optional[str] = None,
        unsub_url: Optional[str] = None,
    ) -> bool:
        """Synchronous SMTP execution designed to run in executor. Logs every step.
        Supports intelligent SSL/TLS auto-detection, fallback ports, and resilient handshakes.
        """
        host = (smtp_profile.get("host") or "").strip()
        port = int(smtp_profile.get("port", 587) or 587)
        username = (smtp_profile.get("username") or "").strip()
        from app.services.smtp_service import clean_app_password
        raw_password = decrypt_string(str(smtp_profile.get("password") or "").strip())
        clean_password = clean_app_password(raw_password, host)
        encryption = (smtp_profile.get("encryption") or "TLS").upper().strip()
        timeout = int(smtp_profile.get("timeout", 20) or 20)
        from_email = (smtp_profile.get("from_email") or smtp_profile.get("email") or username).strip()
        from_name = (smtp_profile.get("from_name") or smtp_profile.get("name") or "").strip()
        # Clean any legacy generic "Default Relay" placeholder so recipients never see "Default Relay"
        if from_name.lower().startswith("default relay") or from_name.lower() in ["default smtp (env)", "default outbound (env)"]:
            clean_candidate = (
                smtp_profile.get("sender_name")
                or (username.split("@")[0].replace(".", " ").title() if "@" in username else "")
                or "Lead Finder"
            )
            from_name = clean_candidate

        # 1. Clean plain-text fallback so spam filters don't penalize missing text part
        if not text and html:
            clean_text = re.sub(r'<style\b[^>]*>[\s\S]*?</style>', '', html, flags=re.I)
            clean_text = re.sub(r'<script\b[^>]*>[\s\S]*?</script>', '', clean_text, flags=re.I)
            clean_text = re.sub(r'<br\s*/?>', '\n', clean_text, flags=re.I)
            clean_text = re.sub(r'</p>', '\n\n', clean_text, flags=re.I)
            clean_text = re.sub(r'<[^>]+>', '', clean_text)
            clean_text = re.sub(r'\n{3,}', '\n\n', clean_text).strip()
            text = clean_text or "Please enable HTML view to view this message."

        # 2. Extract & prepare inline CID images (supports local uploads & base64 data URIs)
        inline_images: List[Dict[str, Any]] = []
        processed_html = html or ""

        # 2a. Base64 data URIs: convert to native inline MIMEImage attachments
        def _b64_repl(match):
            prefix, subtype, b64_str, suffix = match.group(1), match.group(2).lower(), match.group(3), match.group(4)
            if subtype == "jpg":
                subtype = "jpeg"
            try:
                img_bytes = base64.b64decode(b64_str)
                cid = f"img_{uuid.uuid4().hex[:10]}"
                inline_images.append({
                    "cid": cid,
                    "bytes": img_bytes,
                    "subtype": subtype,
                    "filename": f"inline_{len(inline_images)}.{subtype}"
                })
                return f"{prefix}cid:{cid}{suffix}"
            except Exception as b64_err:
                logger.warning(f"[EmailAI-SMTP] Failed to decode base64 inline image: {b64_err}")
                return match.group(0)

        if processed_html and "data:image/" in processed_html:
            processed_html = re.sub(
                r'(<img\b[^>]*\bsrc=["\'])data:image/([a-zA-Z0-9_\-+]+);base64,([A-Za-z0-9+/=]+)(["\'])',
                _b64_repl,
                processed_html,
                flags=re.IGNORECASE
            )

        # 2b. Local uploads (/api/v1/uploads/images/<fname> or /uploads/images/<fname>)
        def _upload_repl(match):
            prefix, fname, suffix = match.group(1), match.group(2), match.group(3)
            clean_fname = fname.split("?")[0].split("#")[0].strip()
            target_path = _UPLOAD_DIR / "images" / clean_fname
            if target_path.exists():
                try:
                    with open(target_path, "rb") as f:
                        img_bytes = f.read()
                    ext = target_path.suffix.lower().lstrip(".")
                    if ext == "jpg":
                        ext = "jpeg"
                    cid = f"img_{uuid.uuid4().hex[:10]}"
                    inline_images.append({
                        "cid": cid,
                        "bytes": img_bytes,
                        "subtype": ext,
                        "filename": clean_fname
                    })
                    return f"{prefix}cid:{cid}{suffix}"
                except Exception as read_err:
                    logger.warning(f"[EmailAI-SMTP] Failed to read local uploaded image {clean_fname}: {read_err}")
            return match.group(0)

        if processed_html and ("uploads/images/" in processed_html or "media/stream/images/" in processed_html):
            processed_html = re.sub(
                r'(<img\b[^>]*\bsrc=["\'])[^"\']*/(?:api/v1/)?(?:uploads|media/stream)/images/([^"\'\s>?]+)(?:\?[^"\'\s>]+)?(["\'])',
                _upload_repl,
                processed_html,
                flags=re.IGNORECASE
            )

        # 3. Assemble MIME structure:
        # If inline images exist:
        #   multipart/related
        #     -> multipart/alternative
        #          -> text/plain
        #          -> text/html (referencing cid:<id>)
        #     -> image/* (Content-ID: <id>)
        alt_part = MIMEMultipart('alternative')
        if text:
            alt_part.attach(MIMEText(text, 'plain', 'utf-8'))
        if processed_html:
            alt_part.attach(MIMEText(processed_html, 'html', 'utf-8'))

        if inline_images:
            msg = MIMEMultipart('related')
            msg.attach(alt_part)
            for img_info in inline_images:
                try:
                    mime_img = MIMEImage(img_info['bytes'], _subtype=img_info['subtype'])
                    mime_img.add_header('Content-ID', f"<{img_info['cid']}>")
                    mime_img.add_header('Content-Disposition', 'inline', filename=img_info.get('filename', 'image'))
                    msg.attach(mime_img)
                except Exception as img_att_err:
                    logger.warning(f"[EmailAI-SMTP] Failed to attach inline image CID {img_info['cid']}: {img_att_err}")
        else:
            msg = alt_part

        msg['Subject'] = subject
        if from_name:
            msg['From'] = f"{from_name} <{from_email}>"
        else:
            msg['From'] = from_email
        msg['To'] = to_email
        msg['Date'] = email.utils.formatdate(localtime=True)
        msg['MIME-Version'] = '1.0'
        msg['Reply-To'] = from_email
        if message_id:
            msg['Message-ID'] = message_id
        if unsub_url:
            msg['List-Unsubscribe'] = f"<{unsub_url}>"
            msg['List-Unsubscribe-Post'] = "List-Unsubscribe=One-Click"

        # Clean bare envelope sender address
        envelope_sender = from_email
        if "<" in envelope_sender and ">" in envelope_sender:
            envelope_sender = envelope_sender.split("<")[1].split(">")[0].strip()

        # Build permissive SSL context
        context = ssl.create_default_context()
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE

        # Auto-detect primary strategy based on port & encryption:
        # Port 465 -> SSL/SMTPS
        # Port 587 -> STARTTLS
        # Port 25 / 2525 -> STARTTLS or Plaintext
        primary_is_ssl = (port == 465) or (encryption in ["SSL", "SMTPS"])

        strategies = []
        if primary_is_ssl:
            strategies.append({"mode": "SSL", "port": port})
            if port == 465:
                strategies.append({"mode": "TLS", "port": 587})
        else:
            strategies.append({"mode": "TLS", "port": port})
            if port == 587:
                strategies.append({"mode": "SSL", "port": 465})

        last_error = None
        for strat in strategies:
            strat_mode = strat["mode"]
            strat_port = strat["port"]
            server = None
            try:
                logger.info(f"[EmailAI-SMTP] Connecting to {host}:{strat_port} via {strat_mode} (timeout={timeout}s)...")
                if strat_mode == "SSL":
                    server = smtplib.SMTP_SSL(host, strat_port, timeout=timeout, context=context)
                    server.ehlo()
                else:
                    server = smtplib.SMTP(host, strat_port, timeout=timeout)
                    server.ehlo()
                    if encryption != "NONE":
                        try:
                            server.starttls(context=context)
                            server.ehlo()
                        except Exception as tls_ex:
                            logger.warning(f"[EmailAI-SMTP] STARTTLS failed on {host}:{strat_port}: {tls_ex}")
                            if encryption == "TLS":
                                raise

                logger.info(f"[EmailAI-SMTP] Connected to {host}:{strat_port}. Authenticating as {username}...")
                if not clean_password:
                    raise smtplib.SMTPAuthenticationError(
                        535,
                        b"SMTP App Password is missing. Please configure your 16-character Google App Password in Settings -> Email Automation."
                    )
                try:
                    server.login(username, clean_password)
                except smtplib.SMTPServerDisconnected:
                    if clean_password != raw_password:
                        try:
                            server = smtplib.SMTP_SSL(host, strat_port, timeout=timeout, context=context) if strat_mode == "SSL" else smtplib.SMTP(host, strat_port, timeout=timeout)
                            server.ehlo()
                            if strat_mode != "SSL" and encryption != "NONE":
                                server.starttls(context=context)
                                server.ehlo()
                            server.login(username, raw_password)
                        except Exception:
                            raise smtplib.SMTPAuthenticationError(
                                535,
                                b"Google/Gmail rejected credentials and closed the connection. "
                                b"Ensure you are using a 16-character Google App Password (not your Gmail account password) "
                                b"generated from Google Account Security -> 2-Step Verification -> App passwords."
                            )
                    else:
                        raise smtplib.SMTPAuthenticationError(
                            535,
                            b"Google/Gmail rejected credentials and closed the connection. "
                            b"Ensure you are using a 16-character Google App Password (not your Gmail account password) "
                            b"generated from Google Account Security -> 2-Step Verification -> App passwords."
                        )
                logger.info(f"[EmailAI-SMTP] Authenticated successfully as {username}")

                # Send message using sendmail for raw envelope control
                server.sendmail(envelope_sender, [to_email], msg.as_string())
                logger.info(f"[EmailAI-SMTP] Message delivered to {to_email} via {host}:{strat_port} (subject='{subject[:60]}')")
                return True

            except smtplib.SMTPAuthenticationError as e:
                logger.error(f"[EmailAI-SMTP] Authentication failed for {username}@{host}:{strat_port}: {e}")
                last_error = f"Authentication failed for {username}. If using Gmail/Yahoo/Outlook, please use an App Password (not your normal account password)."
                break  # Don't try other ports if authentication was rejected

            except smtplib.SMTPResponseException as e:
                logger.error(f"[EmailAI-SMTP] SMTP response exception {e.smtp_code} from {host}:{strat_port}: {e.smtp_error}")
                if e.smtp_code == 530 or b"5.7.0" in (e.smtp_error or b"") or "Authentication Required" in str(e):
                    last_error = (
                        f"Google/Gmail 530 Authentication Required: Outbound email rejected because SMTP was not authenticated. "
                        f"Ensure you have 2-Step Verification ON in your Google Account and generated a 16-character Google App Password, "
                        f"then save it in Settings -> Email Automation."
                    )
                else:
                    last_error = f"SMTP Server error ({e.smtp_code}): {e.smtp_error}"
                break

            except smtplib.SMTPRecipientsRefused as e:
                logger.error(f"[EmailAI-SMTP] Recipient refused {to_email}: {e}")
                last_error = f"Recipient email address refused by mail server: {to_email}"
                break

            except (smtplib.SMTPServerDisconnected, ConnectionResetError, BrokenPipeError, TimeoutError, socket.timeout) as e:
                logger.warning(f"[EmailAI-SMTP] Connection disconnected on {host}:{strat_port} ({strat_mode}): {e}. Attempting fallback if available...")
                last_error = f"Connection unexpectedly closed by {host}:{strat_port}. Please check port (465 for SSL, 587 for TLS), verify your App Password, or ensure your hosting provider does not block outbound SMTP."
                continue

            except Exception as e:
                logger.warning(f"[EmailAI-SMTP] Error on {host}:{strat_port} ({strat_mode}): {e}")
                last_error = str(e)
                continue

            finally:
                if server:
                    try:
                        server.quit()
                    except Exception:
                        pass

        raise Exception(last_error or f"SMTP connection failed for {host}:{port}")

    def _replace_variables(self, text: str, lead: Dict[str, Any]) -> str:
        if not text:
            return ""
        now = datetime.now()
        eff_business = lead.get("business_name") or lead.get("company_name") or lead.get("name") or ""
        eff_owner = lead.get("owner_name") or lead.get("contact_name") or eff_business or "there"
        mapping = {
            "{{business_name}}": eff_business or "your team",
            "{{owner_name}}": eff_owner,
            "{{email}}": lead.get("email") or lead.get("primary_email") or "",
            "{{phone}}": lead.get("phone") or lead.get("whatsapp_number") or "",
            "{{website}}": lead.get("website", ""),
            "{{city}}": lead.get("city", ""),
            "{{state}}": lead.get("state", ""),
            "{{country}}": lead.get("country", ""),
            "{{industry}}": lead.get("industry") or lead.get("category") or "",
            "{{address}}": lead.get("address", ""),
            "{{ai_score}}": str(lead.get("ai_score", "")),
            "{{current_date}}": now.strftime("%B %d, %Y"),
            "{{current_time}}": now.strftime("%I:%M %p")
        }
        for k, v in mapping.items():
            text = text.replace(k, str(v) if v else "")
        # Also replace any legacy static bracket placeholders if present
        text = re.sub(r"\[(?:Recipient(?:'s)?|First|Client|Lead|Contact)\s+Name\]", str(eff_owner), text, flags=re.IGNORECASE)
        text = re.sub(r"\[(?:Company|Business)(?:'s)?\s+Name\]", str(eff_business or "your team"), text, flags=re.IGNORECASE)
        return text

    async def _update_job_status(self, job_id: ObjectId, status: str, error: str = None):
        update = {"status": status, "updated_at": datetime.now(timezone.utc)}
        if error:
            update["error_message"] = error

        await self.db["email_ai_queue"].update_one(
            {"_id": job_id},
            {"$set": update, "$push": {"logs": f"Status changed to {status}" + (f": {error}" if error else "")}}
        )

    async def _release_job(self, job_id: ObjectId, reason: str):
        """Release a locked job back to Pending (e.g. campaign paused or worker cancelled)."""
        await self.db["email_ai_queue"].update_one(
            {"_id": job_id},
            {
                "$set": {"status": "Pending", "next_run": None, "updated_at": datetime.now(timezone.utc)},
                "$push": {"logs": f"Released back to Pending: {reason}"}
            }
        )

    async def _finalize_job(
        self,
        job_id: ObjectId,
        campaign_id: str,
        lead_id: str,
        start_time: Optional[datetime],
        status: str,
        error: str = None,
        email: str = None,
        user_id: Optional[str] = None,
        tracking_id: Optional[str] = None,
    ):
        """Mark a job terminal, update campaign stats/logs, record canonical events, broadcast, and check completion."""
        duration = 0.0
        if start_time:
            duration = (datetime.now(timezone.utc) - start_time).total_seconds()

        safe_error = str(redact_secrets(error)) if error else None
        await self._update_job_status(job_id, status, safe_error)

        now = datetime.now(timezone.utc)
        eff_user_id = str(user_id or "")
        if not eff_user_id:
            camp_doc = await self.db["email_ai_campaigns"].find_one({"_id": ObjectId(campaign_id)}, {"user_id": 1})
            eff_user_id = str((camp_doc or {}).get("user_id") or "")

        if status == "Delivered":
            camp_billing = await self.db["email_ai_campaigns"].find_one(
                {"_id": ObjectId(campaign_id)}, {"billing_mode": 1, "credits_reserved": 1}
            ) or {}
            if eff_user_id and (
                camp_billing.get("billing_mode") == "per_delivered"
                or int(camp_billing.get("credits_reserved") or 0) == 0
            ):
                try:
                    from app.services.credit_service import FEATURE_EMAIL_SEND
                    from app.services.credit_pricing_service import consume_credits_for_feature

                    await consume_credits_for_feature(
                        self.db,
                        user_id=eff_user_id,
                        feature_key=FEATURE_EMAIL_SEND,
                        quantity=1,
                        operation_id=str(job_id),
                        idempotency_key=f"email_delivered:{job_id}",
                        metadata={"campaign_id": campaign_id, "recipient": email},
                    )
                except Exception as cred_exc:
                    logger.warning(f"[EmailAI] Post-delivery credit deduction warning for job {job_id}: {cred_exc}")

            await self.db["email_ai_campaigns"].update_one(
                {"_id": ObjectId(campaign_id)},
                {
                    "$inc": {"stats.sent": 1, "stats.accepted_by_provider": 1},
                    "$push": {
                        "logs": {
                            "status": "sent",
                            "event_type": "accepted_by_provider",
                            "lead_id": lead_id,
                            "email": email,
                            "processed_at": now.isoformat(),
                            "duration": duration,
                        }
                    },
                },
            )
            await record_email_event(
                self.db,
                user_id=eff_user_id,
                event_type="accepted_by_provider",
                campaign_id=campaign_id,
                lead_id=lead_id,
                recipient_email=email,
                tracking_id=tracking_id,
                job_id=str(job_id),
                dedupe_key=f"accepted:{job_id}",
                details={"duration": round(duration, 3)},
                timestamp=now,
            )
        elif status == "Failed":
            classification = classify_smtp_error(safe_error or "")
            event_type = classification["event_type"]
            inc_fields: Dict[str, int] = {"stats.failed": 1}
            if event_type == "hard_bounced":
                inc_fields["stats.hard_bounced"] = 1
            elif event_type == "soft_bounced":
                inc_fields["stats.soft_bounced"] = 1
            elif event_type == "rejected":
                inc_fields["stats.rejected"] = 1

            await self.db["email_ai_campaigns"].update_one(
                {"_id": ObjectId(campaign_id)},
                {
                    "$inc": inc_fields,
                    "$push": {
                        "logs": {
                            "status": "failed",
                            "event_type": event_type,
                            "lead_id": lead_id,
                            "email": email,
                            "processed_at": now.isoformat(),
                            "duration": duration,
                            "error": safe_error,
                        }
                    },
                },
            )
            await record_email_event(
                self.db,
                user_id=eff_user_id,
                event_type=event_type,
                campaign_id=campaign_id,
                lead_id=lead_id,
                recipient_email=email,
                tracking_id=tracking_id,
                job_id=str(job_id),
                details={"error": safe_error, "is_permanent": classification["is_permanent"]},
                timestamp=now,
            )
            await record_email_audit_log(
                self.db,
                user_id=eff_user_id,
                action="DELIVERY_FAILURE",
                resource_type="Campaign",
                resource_id=campaign_id,
                details={
                    "job_id": str(job_id),
                    "lead_id": lead_id,
                    "recipient_email": email,
                    "event_type": event_type,
                    "error": safe_error,
                },
            )
            if classification["should_suppress"] and email:
                await self.db["email_ai_suppression"].update_one(
                    {"user_id": eff_user_id, "email": email.strip().lower()},
                    {
                        "$set": {
                            "user_id": eff_user_id,
                            "email": email.strip().lower(),
                            "reason": "hard_bounce",
                            "source": "smtp_worker",
                            "is_active": True,
                            "updated_at": now,
                        },
                        "$setOnInsert": {"created_at": now},
                    },
                    upsert=True,
                )
        else:  # Skipped / Cancelled
            await self.db["email_ai_campaigns"].update_one(
                {"_id": ObjectId(campaign_id)},
                {
                    "$inc": {"stats.skipped": 1},
                    "$push": {
                        "logs": {
                            "status": "skipped",
                            "event_type": "skipped",
                            "lead_id": lead_id,
                            "email": email,
                            "processed_at": now.isoformat(),
                            "duration": duration,
                            "error": safe_error,
                        }
                    },
                },
            )

        await self._broadcast_status(campaign_id, lead_id, status, safe_error, email=email)
        await self._check_campaign_completion(campaign_id)

    async def _check_sending_limits(
        self,
        uid_str: str,
        campaign: Dict[str, Any],
        smtp_profile: Dict[str, Any],
    ) -> Optional[Tuple[datetime, str, str, int, int]]:
        """Enforce hard hourly and daily sending limits against dated accepted_by_provider events.

        Returns ``(next_run, reason, scope, hourly_sent, daily_sent)`` when deferred, else ``None``.
        """
        if not uid_str:
            return None

        rules = campaign.get("rules") or {}
        try:
            campaign_daily = int(rules.get("max_per_day") or 0)
        except (TypeError, ValueError):
            campaign_daily = 0
        try:
            campaign_hourly = int(rules.get("max_per_hour") or 0)
        except (TypeError, ValueError):
            campaign_hourly = 0
        try:
            profile_daily = int(smtp_profile.get("daily_limit") or 0)
        except (TypeError, ValueError):
            profile_daily = 0
        try:
            profile_hourly = int(smtp_profile.get("hourly_limit") or 0)
        except (TypeError, ValueError):
            profile_hourly = 0

        user_conds: List[Dict[str, Any]] = [{"user_id": uid_str}]
        if ObjectId.is_valid(uid_str):
            user_conds.append({"user_id": ObjectId(uid_str)})
        user_settings = await self.db["settings"].find_one({"$or": user_conds}, {"daily_limit": 1})
        try:
            settings_daily = int((user_settings or {}).get("daily_limit") or 0)
        except (TypeError, ValueError):
            settings_daily = 0

        positive_daily_caps = [c for c in (campaign_daily, profile_daily, settings_daily) if c > 0]
        daily_cap = min(positive_daily_caps) if positive_daily_caps else 0
        positive_hourly_caps = [c for c in (campaign_hourly, profile_hourly) if c > 0]
        hourly_cap = min(positive_hourly_caps) if positive_hourly_caps else 0

        if daily_cap <= 0 and hourly_cap <= 0:
            return None

        now = datetime.now(timezone.utc)
        today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        one_hour_ago = now - timedelta(hours=1)

        hourly_sent = 0
        daily_sent = 0

        if hourly_cap > 0:
            hourly_sent = await self.db["email_events"].count_documents({
                "user_id": uid_str,
                "event_type": "accepted_by_provider",
                "timestamp": {"$gte": one_hour_ago},
            })
            if hourly_sent >= hourly_cap:
                next_run = now + timedelta(minutes=10)
                reason = f"Deferred: hourly sending limit reached ({hourly_sent}/{hourly_cap} sent in the last hour)."
                return (next_run, reason, "hourly", hourly_sent, daily_sent)

        if daily_cap > 0:
            daily_sent = await self.db["email_events"].count_documents({
                "user_id": uid_str,
                "event_type": "accepted_by_provider",
                "timestamp": {"$gte": today_start},
            })
            if daily_sent >= daily_cap:
                next_run = today_start + timedelta(days=1, minutes=5)
                reason = f"Deferred: daily sending limit reached ({daily_sent}/{daily_cap} sent today UTC)."
                return (next_run, reason, "daily", hourly_sent, daily_sent)

        return None

    async def _apply_campaign_throttle(self, campaign_id: str, delay_seconds: float):
        """Pushes the next_run time of all Pending jobs in this campaign to throttle sending rate."""
        next_run = datetime.now(timezone.utc) + timedelta(seconds=delay_seconds)
        await self.db["email_ai_queue"].update_many(
            {"campaign_id": campaign_id, "status": "Pending"},
            {"$set": {"next_run": next_run}}
        )

    async def _check_campaign_completion(self, campaign_id: str):
        """Mark a RUNNING campaign as COMPLETED once every queue job is terminal."""
        campaign = await self.db["email_ai_campaigns"].find_one(
            {"_id": ObjectId(campaign_id)}, {"status": 1}
        )
        if not campaign or campaign.get("status") != "RUNNING":
            return
        if await self._is_campaign_finished(campaign_id):
            await self._mark_campaign_completed(campaign_id)

    async def _mark_campaign_completed(self, campaign_id: str):
        sent = await self.db["email_ai_queue"].count_documents({"campaign_id": campaign_id, "status": "Delivered"})
        failed = await self.db["email_ai_queue"].count_documents({"campaign_id": campaign_id, "status": "Failed"})
        skipped = await self.db["email_ai_queue"].count_documents(
            {"campaign_id": campaign_id, "status": {"$in": ["Skipped", "Cancelled"]}}
        )
        now = datetime.now(timezone.utc)
        result = await self.db["email_ai_campaigns"].update_one(
            {"_id": ObjectId(campaign_id), "status": "RUNNING"},
            {
                "$set": {
                    "status": "COMPLETED",
                    "completed_at": now,
                    "updated_at": now,
                    "stats": {"sent": sent, "failed": failed, "skipped": skipped, "queued": 0},
                },
                "$push": {"logs": {"status": "completed", "lead_id": None, "processed_at": now.isoformat(), "duration": 0, "message": "Campaign completed"}}
            }
        )
        if result.modified_count == 0:
            return
        logger.info(f"[EmailAI] Campaign {campaign_id} COMPLETED: sent={sent}, failed={failed}, skipped={skipped}")
        await self._broadcast_campaign_event(campaign_id, "COMPLETED", {"sent": sent, "failed": failed, "skipped": skipped})

    async def _broadcast_status(self, campaign_id: str, lead_id: str, status: str, error: str = None, email: str = None):
        """Broadcast a per-lead status event over the campaign's WebSocket room.

        The event payload mirrors what the Live Dashboard expects: a lowercase
        ``type`` (email_preparing/smtp_connecting/email_sending/email_sent/
        email_failed/email_skipped) plus a normalized ``status`` field.
        """
        event_map = {
            "Preparing": ("email_preparing", "Preparing"),
            "Connecting SMTP": ("smtp_connecting", "Connecting"),
            "Sending": ("email_sending", "Sending"),
            "Delivered": ("email_sent", "Delivered"),
            "Failed": ("email_failed", "Failed"),
            "Skipped": ("email_skipped", "Skipped"),
        }
        event_type, display_status = event_map.get(status, ("system_log", status))

        payload = {
            "type": event_type,
            "campaign_id": campaign_id,
            "lead_id": lead_id,
            "email": email,
            "status": display_status,
            "error": error,
            "timestamp": datetime.now(timezone.utc).isoformat()
        }

        try:
            await ws_manager.broadcast_to_job(campaign_id, payload)
            # Global sync broadcast so open pages invalidate their React Query caches immediately
            await ws_manager.broadcast({
                "type": event_type,
                "event_type": event_type,
                "campaign_id": campaign_id,
                "lead_id": lead_id,
                "email": email,
                "status": display_status,
                "error": error,
                "timestamp": datetime.now(timezone.utc).isoformat()
            })
        except Exception as e:
            logger.error(f"[EmailAI-SmtpWorker] WebSocket broadcast failed for campaign {campaign_id}: {e}")

    async def _broadcast_campaign_event(self, campaign_id: str, status: str, data: Optional[Dict[str, Any]] = None):
        """Broadcast a campaign-level event (RUNNING / COMPLETED)."""
        payload = {
            "type": "email_campaign_completed" if status == "COMPLETED" else "email_campaign_status",
            "campaign_id": campaign_id,
            "status": status,
            "data": data or {},
            "timestamp": datetime.now(timezone.utc).isoformat()
        }
        try:
            await ws_manager.broadcast_to_job(campaign_id, payload)
            await ws_manager.broadcast({
                "type": payload["type"],
                "event_type": payload["type"],
                "campaign_id": campaign_id,
                "status": status,
                "data": data or {},
                "timestamp": datetime.now(timezone.utc).isoformat()
            })
        except Exception as e:
            logger.error(f"[EmailAI-SmtpWorker] Campaign broadcast failed for campaign {campaign_id}: {e}")
