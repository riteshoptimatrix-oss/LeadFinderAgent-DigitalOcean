"""
Deliverability, event tracking, SMTP error classification, audit logging,
secret redaction, and DNS (SPF / DKIM / DMARC / MX) verification helpers
for the Mail Sender & Email AI modules.
"""

from __future__ import annotations

import asyncio
import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

try:
    import dns.resolver  # type: ignore
except ImportError:
    dns = None  # type: ignore

logger = logging.getLogger(__name__)

# Canonical email lifecycle events
CANONICAL_EVENTS = (
    "queued",
    "sending",
    "accepted_by_provider",
    "delivered",
    "soft_bounced",
    "hard_bounced",
    "rejected",
    "failed",
    "opened",
    "clicked",
    "replied",
    "unsubscribed",
    "complained",
)

SENSITIVE_KEY_PATTERNS = (
    "password",
    "smtp_pass",
    "passwd",
    "secret",
    "token",
    "api_key",
    "apikey",
    "authorization",
    "auth_header",
    "private_key",
)

COMMON_DKIM_SELECTORS = (
    "google",
    "default",
    "selector1",
    "selector2",
    "k1",
    "s1",
    "s2",
    "mail",
    "dkim",
    "smtp",
)


def redact_secrets(data: Any) -> Any:
    """Recursively redact any sensitive keys/secrets before logging or exporting."""
    if isinstance(data, dict):
        sanitized: Dict[str, Any] = {}
        for k, v in data.items():
            key_lower = str(k).lower()
            if any(pat in key_lower for pat in SENSITIVE_KEY_PATTERNS):
                sanitized[k] = "[REDACTED]" if v else ""
            else:
                sanitized[k] = redact_secrets(v)
        return sanitized
    if isinstance(data, list):
        return [redact_secrets(item) for item in data]
    if isinstance(data, str):
        # Redact inline auth/bearer/password strings if accidentally embedded
        cleaned = re.sub(r"(?i)(bearer\s+)[a-z0-9\-._~+/]+=*", r"\1[REDACTED]", data)
        cleaned = re.sub(r"(?i)(password|smtp_pass|token|secret)\s*[:=]\s*\S+", r"\1=[REDACTED]", cleaned)
        return cleaned
    return data


def classify_smtp_error(error_message: str) -> Dict[str, Any]:
    """
    Classify an SMTP or worker error into a canonical event category and retryability.

    Returns:
        {
            "event_type": "hard_bounced" | "soft_bounced" | "rejected" | "failed",
            "queue_status": "Hard Bounced" | "Soft Bounced" | "Rejected" | "Failed",
            "is_permanent": bool,
            "should_suppress": bool,
            "user_action": str,
        }
    """
    msg = (error_message or "").strip()
    lower = msg.lower()

    # Permanent recipient / mailbox failures -> Hard Bounce (never retry, auto-suppress)
    hard_bounce_markers = (
        "550 5.1.1",
        "550-5.1.1",
        "5.1.1",
        "user unknown",
        "no such user",
        "mailbox unavailable",
        "mailbox not found",
        "does not exist",
        "recipient address rejected",
        "unknown user",
        "invalid email",
        "account disabled",
        "551 ",
        "553 ",
    )
    if any(m in lower for m in hard_bounce_markers):
        return {
            "event_type": "hard_bounced",
            "queue_status": "Hard Bounced",
            "is_permanent": True,
            "should_suppress": True,
            "user_action": "Recipient address is invalid or unreachable. Automatically suppressed from future sends.",
        }

    # Permanent policy / spam / auth rejections -> Rejected (never retry)
    rejected_markers = (
        "554",
        "552",
        "535",
        "530",
        "5.7.1",
        "5.7.0",
        "authentication failed",
        "authentication required",
        "rejected credentials",
        "policy",
        "blocked",
        "spam",
        "dmarc",
        "spf",
        "dkim",
        "relay access denied",
        "sender address rejected",
    )
    if any(m in lower for m in rejected_markers):
        return {
            "event_type": "rejected",
            "queue_status": "Rejected",
            "is_permanent": True,
            "should_suppress": False,
            "user_action": "Provider rejected the message due to authentication, policy, or sender reputation. Verify Mail Sender credentials and DNS records.",
        }

    # Temporary rate limit / deferral -> Soft Bounce (eligible for exponential backoff retry)
    soft_bounce_markers = (
        "421",
        "450",
        "451",
        "452",
        "4.2.1",
        "4.7.0",
        "rate limit",
        "too many",
        "try again",
        "temporarily",
        "throttl",
        "mailbox full",
        "quota exceeded",
        "greylist",
    )
    if any(m in lower for m in soft_bounce_markers):
        return {
            "event_type": "soft_bounced",
            "queue_status": "Soft Bounced",
            "is_permanent": False,
            "should_suppress": False,
            "user_action": "Temporary deferral or provider rate limit. Will retry automatically with backoff.",
        }

    # Missing internal resources -> permanent config failure
    if any(m in lower for m in ("template or lead missing", "template missing", "lead missing", "smtp profile not found")):
        return {
            "event_type": "failed",
            "queue_status": "Failed",
            "is_permanent": True,
            "should_suppress": False,
            "user_action": "Campaign template, lead, or SMTP profile is missing.",
        }

    # Transient network/timeout failures -> Failed (retryable)
    return {
        "event_type": "failed",
        "queue_status": "Failed",
        "is_permanent": False,
        "should_suppress": False,
        "user_action": "Transient connection or timeout error. Will retry if attempts remain.",
    }


async def record_email_event(
    db: Any,
    *,
    user_id: str,
    event_type: str,
    campaign_id: Optional[str] = None,
    lead_id: Optional[str] = None,
    recipient_email: Optional[str] = None,
    tracking_id: Optional[str] = None,
    job_id: Optional[str] = None,
    provider: Optional[str] = None,
    dedupe_key: Optional[str] = None,
    details: Optional[Dict[str, Any]] = None,
    timestamp: Optional[datetime] = None,
) -> bool:
    """
    Persist a dated, deduplicated email lifecycle event to `email_events`.
    Returns True if a new event was inserted, False if deduplicated/skipped.
    """
    if event_type not in CANONICAL_EVENTS:
        logger.warning(f"[EmailEvents] Unknown event_type '{event_type}' recorded")

    now = timestamp or datetime.now(timezone.utc)
    if dedupe_key:
        existing = await db["email_events"].find_one({"dedupe_key": dedupe_key}, {"_id": 1})
        if existing:
            return False

    doc: Dict[str, Any] = {
        "user_id": str(user_id or ""),
        "campaign_id": str(campaign_id) if campaign_id else None,
        "lead_id": str(lead_id) if lead_id else None,
        "recipient_email": (recipient_email or "").strip().lower() or None,
        "tracking_id": tracking_id,
        "job_id": str(job_id) if job_id else None,
        "event_type": event_type,
        "provider": provider or "smtp",
        "dedupe_key": dedupe_key,
        "details": redact_secrets(details or {}),
        "timestamp": now,
        "date": now.strftime("%Y-%m-%d"),
    }
    await db["email_events"].insert_one(doc)
    return True


async def record_email_audit_log(
    db: Any,
    *,
    user_id: str,
    action: str,
    resource_type: str,
    resource_id: Optional[str] = None,
    details: Optional[Dict[str, Any]] = None,
    performed_by: str = "system",
) -> None:
    """Write a redacted audit log entry to `email_ai_audit_logs`."""
    try:
        doc = {
            "user_id": str(user_id or ""),
            "action": action,
            "resource_type": resource_type,
            "resource_id": str(resource_id) if resource_id else None,
            "details": redact_secrets(details or {}),
            "performed_by": performed_by,
            "created_at": datetime.now(timezone.utc),
        }
        await db["email_ai_audit_logs"].insert_one(doc)
    except Exception as ex:
        logger.warning(f"[AuditLog] Failed to write audit log ({action}): {ex}")


def _query_txt_records_sync(hostname: str, timeout: float = 3.5) -> Tuple[Optional[List[str]], Optional[str]]:
    """Query DNS TXT records synchronously. Returns (records, error_message)."""
    if dns is None:
        return None, "dnspython library is not installed on the server."
    try:
        resolver = dns.resolver.Resolver()
        resolver.lifetime = timeout
        resolver.timeout = timeout
        answers = resolver.resolve(hostname, "TXT")
        records: List[str] = []
        for rdata in answers:
            # TXT strings can be split across multiple quoted chunks
            txt = "".join(
                part.decode("utf-8", errors="ignore") if isinstance(part, bytes) else str(part)
                for part in getattr(rdata, "strings", [str(rdata)])
            )
            records.append(txt.strip())
        return records, None
    except dns.resolver.NXDOMAIN:
        return [], None
    except dns.resolver.NoAnswer:
        return [], None
    except dns.resolver.NoNameservers:
        return None, "No nameservers responded for this domain."
    except Exception as ex:
        return None, f"DNS lookup error: {type(ex).__name__}"


def _query_mx_records_sync(domain: str, timeout: float = 3.5) -> Tuple[Optional[List[str]], Optional[str]]:
    if dns is None:
        return None, "dnspython library is not installed on the server."
    try:
        resolver = dns.resolver.Resolver()
        resolver.lifetime = timeout
        resolver.timeout = timeout
        answers = resolver.resolve(domain, "MX")
        hosts = sorted(
            [(int(r.preference), str(r.exchange).rstrip(".").lower()) for r in answers],
            key=lambda x: x[0],
        )
        return [h for _, h in hosts if h], None
    except (dns.resolver.NXDOMAIN, dns.resolver.NoAnswer):
        return [], None
    except Exception as ex:
        return None, f"MX lookup error: {type(ex).__name__}"


def check_domain_dns_health_sync(domain: str, dkim_selector: Optional[str] = None) -> Dict[str, Any]:
    """
    Perform real DNS checks for MX, SPF, DKIM, and DMARC on a sending domain.
    Uses clear statuses: Verified | Pending | Failed | Not Configured | Unable to Verify.
    """
    clean_domain = (domain or "").strip().lower().lstrip("@")
    if not clean_domain or "." not in clean_domain:
        return {
            "domain": clean_domain,
            "domain_verification_status": "Not Configured",
            "mx": {"status": "Not Configured", "records": [], "message": "No valid sending domain provided."},
            "spf": {"status": "Not Configured", "record": None, "message": "No valid sending domain provided."},
            "dkim": {"status": "Not Configured", "selector": None, "record": None, "message": "No valid sending domain provided."},
            "dmarc": {"status": "Not Configured", "record": None, "policy": None, "message": "No valid sending domain provided."},
            "guidance": ["Enter a valid sender email address to check domain authentication records."],
        }

    guidance: List[str] = []

    # 1. MX Check
    mx_records, mx_err = _query_mx_records_sync(clean_domain)
    if mx_err:
        mx_res = {"status": "Unable to Verify", "records": [], "message": mx_err}
    elif mx_records:
        mx_res = {"status": "Verified", "records": mx_records[:5], "message": f"Found {len(mx_records)} MX record(s)."}
    else:
        mx_res = {"status": "Not Configured", "records": [], "message": "No MX records found for this domain."}
        guidance.append("Add MX records if this domain also receives replies/bounces.")

    # 2. SPF Check
    txt_records, spf_err = _query_txt_records_sync(clean_domain)
    spf_matches = [r for r in (txt_records or []) if r.lower().startswith("v=spf1")]
    if spf_err:
        spf_res = {"status": "Unable to Verify", "record": None, "message": spf_err}
    elif len(spf_matches) > 1:
        spf_res = {
            "status": "Failed",
            "record": spf_matches[0],
            "message": f"Multiple SPF records detected ({len(spf_matches)}). RFC 7208 allows only one v=spf1 record.",
        }
        guidance.append("Merge multiple v=spf1 TXT records into a single SPF record.")
    elif len(spf_matches) == 1:
        spf_val = spf_matches[0]
        if "+all" in spf_val.lower():
            spf_res = {
                "status": "Failed",
                "record": spf_val,
                "message": "SPF uses '+all' which permits any server to spoof your domain.",
            }
            guidance.append("Replace '+all' with '~all' or '-all' in your SPF TXT record.")
        elif "~all" in spf_val.lower() or "-all" in spf_val.lower():
            spf_res = {
                "status": "Verified",
                "record": spf_val,
                "message": "Valid SPF record found with strict/softfail qualifier.",
            }
        else:
            spf_res = {
                "status": "Pending",
                "record": spf_val,
                "message": "SPF record found, but missing explicit '~all' or '-all' mechanism.",
            }
            guidance.append("End your SPF record with '~all' or '-all' to enforce authorized senders.")
    else:
        spf_res = {
            "status": "Not Configured",
            "record": None,
            "message": "No SPF (v=spf1) TXT record found on this domain.",
        }
        guidance.append(f"Publish a TXT record on {clean_domain}: v=spf1 include:<your-provider> ~all")

    # 3. DMARC Check
    dmarc_records, dmarc_err = _query_txt_records_sync(f"_dmarc.{clean_domain}")
    dmarc_matches = [r for r in (dmarc_records or []) if r.lower().startswith("v=dmarc1")]
    if dmarc_err:
        dmarc_res = {"status": "Unable to Verify", "record": None, "policy": None, "message": dmarc_err}
    elif len(dmarc_matches) == 1:
        dmarc_val = dmarc_matches[0]
        policy_match = re.search(r"(?:^|;\s*)p\s*=\s*(none|quarantine|reject)", dmarc_val, re.IGNORECASE)
        policy = policy_match.group(1).lower() if policy_match else "unknown"
        if policy in ("quarantine", "reject"):
            dmarc_res = {
                "status": "Verified",
                "record": dmarc_val,
                "policy": policy,
                "message": f"DMARC enforced with policy p={policy}.",
            }
        elif policy == "none":
            dmarc_res = {
                "status": "Pending",
                "record": dmarc_val,
                "policy": "none",
                "message": "DMARC record is in monitoring mode (p=none). Upgrade to p=quarantine or p=reject for U.S. inbox placement.",
            }
            guidance.append("Consider upgrading DMARC policy from p=none to p=quarantine or p=reject once SPF/DKIM alignment is confirmed.")
        else:
            dmarc_res = {
                "status": "Failed",
                "record": dmarc_val,
                "policy": policy,
                "message": "DMARC record found but missing a valid p= policy tag.",
            }
            guidance.append("Fix _dmarc TXT record to include p=quarantine or p=reject.")
    elif len(dmarc_matches) > 1:
        dmarc_res = {
            "status": "Failed",
            "record": dmarc_matches[0],
            "policy": None,
            "message": "Multiple DMARC records found; only one _dmarc TXT record is permitted.",
        }
        guidance.append("Remove duplicate _dmarc TXT records.")
    else:
        dmarc_res = {
            "status": "Not Configured",
            "record": None,
            "policy": None,
            "message": f"No DMARC record found at _dmarc.{clean_domain}.",
        }
        guidance.append(f"Add a DMARC TXT record at _dmarc.{clean_domain}: v=DMARC1; p=quarantine; rua=mailto:dmarc@{clean_domain}")

    # 4. DKIM Check
    selectors_to_try = [dkim_selector.strip()] if dkim_selector and dkim_selector.strip() else list(COMMON_DKIM_SELECTORS)
    dkim_res: Dict[str, Any] = {
        "status": "Pending",
        "selector": None,
        "record": None,
        "message": "Could not auto-detect a DKIM selector from common defaults; specify your provider's selector if DKIM is enabled.",
    }
    had_dns_error = False
    for sel in selectors_to_try:
        dkim_host = f"{sel}._domainkey.{clean_domain}"
        recs, dkim_err = _query_txt_records_sync(dkim_host)
        if dkim_err:
            had_dns_error = True
            continue
        valid = [r for r in (recs or []) if "p=" in r.lower() or "v=dkim1" in r.lower()]
        if valid:
            dkim_res = {
                "status": "Verified",
                "selector": sel,
                "record": valid[0][:160] + ("..." if len(valid[0]) > 160 else ""),
                "message": f"DKIM public key found at selector '{sel}'.",
            }
            break
    else:
        if had_dns_error and dkim_selector:
            dkim_res = {
                "status": "Unable to Verify",
                "selector": dkim_selector,
                "record": None,
                "message": "DNS lookup failed while checking DKIM selector.",
            }
        elif dkim_selector:
            dkim_res = {
                "status": "Not Configured",
                "selector": dkim_selector,
                "record": None,
                "message": f"No DKIM record found at {dkim_selector}._domainkey.{clean_domain}.",
            }
            guidance.append(f"Publish your provider's DKIM TXT record at {dkim_selector}._domainkey.{clean_domain}.")
        else:
            guidance.append("Verify DKIM signing is enabled in your email provider and check its custom selector.")

    # Overall Domain Verification Status (never claim Verified unless SPF + DMARC + DKIM are all Verified)
    statuses = [spf_res["status"], dkim_res["status"], dmarc_res["status"]]
    if all(s == "Verified" for s in statuses):
        overall = "Verified"
    elif any(s == "Failed" for s in statuses):
        overall = "Failed"
    elif all(s == "Unable to Verify" for s in statuses):
        overall = "Unable to Verify"
    elif all(s == "Not Configured" for s in statuses):
        overall = "Not Configured"
    else:
        overall = "Pending"

    return {
        "domain": clean_domain,
        "domain_verification_status": overall,
        "note": "DNS record presence alone does not guarantee inbox placement; your SMTP From domain must also align with your SPF/DKIM signing domain.",
        "mx": mx_res,
        "spf": spf_res,
        "dkim": dkim_res,
        "dmarc": dmarc_res,
        "guidance": guidance,
    }


async def check_domain_dns_health_async(domain: str, dkim_selector: Optional[str] = None) -> Dict[str, Any]:
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, check_domain_dns_health_sync, domain, dkim_selector)
