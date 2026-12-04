from fastapi import APIRouter, Depends, HTTPException, status, Request
from typing import Optional, Dict, Any, Callable, Awaitable
from motor.motor_asyncio import AsyncIOMotorDatabase
import asyncio
import time
import uuid
import logging

from app.api.dependencies import get_current_user
from app.db.database import get_db
from app.models.user import UserInDB
from app.services.credit_service import (
    FEATURE_AI_CONTENT,
    refund_credits,
)
from app.services.credit_pricing_service import consume_credits_for_feature

from app.models.ai_content import (
    GenerateContentRequest,
    GenerateContentResponse,
    ModifyContentRequest,
    ModifyContentResponse,
    SessionStartRequest,
    SessionStatusResponse,
    ContentJobCreateResponse,
    ContentJobStatusResponse,
)
from app.services.ai_content.gemini_service import gemini_service

logger = logging.getLogger("ai_content.route")

router = APIRouter()

_JOB_TTL_SECONDS = 900  # 15 minutes
_content_jobs: Dict[str, Dict[str, Any]] = {}


def _prune_expired_jobs() -> None:
    now = time.monotonic()
    expired = [
        jid for jid, job in _content_jobs.items()
        if now - job.get("updated_at", now) > _JOB_TTL_SECONDS
    ]
    for jid in expired:
        _content_jobs.pop(jid, None)


async def _execute_content_job(
    job_id: str,
    runner: Callable[[], Awaitable[str]],
    timeout_message: str,
    db: Optional[AsyncIOMotorDatabase] = None,
    user_id: Optional[str] = None,
    deducted_amount: int = 0,
    idempotency_key: Optional[str] = None,
) -> None:
    """Runs a Gemini content generation/modification task in the background."""
    job = _content_jobs.get(job_id)
    if not job:
        return
    job["status"] = "running"
    job["updated_at"] = time.monotonic()

    async def _refund_on_failure(reason: str) -> None:
        if db is not None and user_id and deducted_amount > 0:
            try:
                await refund_credits(
                    db,
                    user_id=user_id,
                    amount=deducted_amount,
                    feature_name=FEATURE_AI_CONTENT,
                    operation_id=job_id,
                    idempotency_key=idempotency_key,
                    reason=reason,
                )
            except Exception as ref_err:
                logger.error(f"Failed to refund credits for job {job_id}: {ref_err}")

    try:
        result_text = await asyncio.wait_for(runner(), timeout=135)
        if not result_text:
            await _refund_on_failure("Empty response received from OptiAI")
            job.update({
                "status": "failed",
                "success": False,
                "response": None,
                "error": "Extraction failed: Empty response received from OptiAI.",
                "updated_at": time.monotonic(),
            })
        else:
            job.update({
                "status": "completed",
                "success": True,
                "response": result_text,
                "error": None,
                "updated_at": time.monotonic(),
            })
    except (TimeoutError, asyncio.TimeoutError) as te:
        logger.error(f"Async job {job_id} timed out: {te}")
        await _refund_on_failure("OptiAI request timed out")
        detail = str(te).strip() if str(te).strip() else timeout_message
        job.update({
            "status": "failed",
            "success": False,
            "response": None,
            "error": detail,
            "updated_at": time.monotonic(),
        })
    except Exception as e:
        logger.error(f"Async job {job_id} failed: {e}", exc_info=True)
        await _refund_on_failure(f"Content operation failed: {str(e)}")
        job.update({
            "status": "failed",
            "success": False,
            "response": None,
            "error": f"Content operation failed: {str(e)}",
            "updated_at": time.monotonic(),
        })


def _enqueue_content_job(
    runner: Callable[[], Awaitable[str]],
    timeout_message: str,
    db: Optional[AsyncIOMotorDatabase] = None,
    user_id: Optional[str] = None,
    deducted_amount: int = 0,
    idempotency_key: Optional[str] = None,
) -> ContentJobCreateResponse:
    _prune_expired_jobs()
    job_id = uuid.uuid4().hex
    _content_jobs[job_id] = {
        "job_id": job_id,
        "status": "pending",
        "success": None,
        "response": None,
        "error": None,
        "updated_at": time.monotonic(),
    }
    asyncio.create_task(
        _execute_content_job(
            job_id,
            runner,
            timeout_message,
            db=db,
            user_id=user_id,
            deducted_amount=deducted_amount,
            idempotency_key=idempotency_key,
        )
    )
    return ContentJobCreateResponse(job_id=job_id, status="pending")


@router.post("/generate", response_model=GenerateContentResponse)
async def generate_content(
    payload: GenerateContentRequest,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db),
):
    
    user_query = payload.user_query.strip()
    if not user_query:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="User query cannot be empty."
        )

    uid = str(current_user.id)
    idem_key = f"ai_gen:{uid}:{uuid.uuid4().hex}"
    deducted_res = await consume_credits_for_feature(
        db,
        user_id=uid,
        feature_key=FEATURE_AI_CONTENT,
        quantity=1,
        idempotency_key=idem_key,
        metadata={"action": "generate", "query_preview": user_query[:80]},
    )
    deducted_amt = deducted_res.get("deducted", 0)

    try:
        logger.info(f"Received content generation request: {user_query[:60]}...")
        result_text = await gemini_service.generate_content(user_query)
        
        if not result_text:
            if deducted_amt > 0:
                await refund_credits(db, user_id=uid, amount=deducted_amt, feature_name=FEATURE_AI_CONTENT, idempotency_key=idem_key, reason="Empty response from OptiAI")
            return GenerateContentResponse(
                success=False,
                response=None,
                error="Extraction failed: Empty response received from OptiAI."
            )

        return GenerateContentResponse(
            success=True,
            response=result_text,
            error=None
        )

    except TimeoutError as te:
        logger.error(f"Generation timed out: {te}")
        if deducted_amt > 0:
            await refund_credits(db, user_id=uid, amount=deducted_amt, feature_name=FEATURE_AI_CONTENT, idempotency_key=idem_key, reason="OptiAI timed out")
        return GenerateContentResponse(
            success=False,
            response=None,
            error="Opti AI timed out while generating content. Please try again."
        )
    except Exception as e:
        logger.error(f"Error during content generation: {e}", exc_info=True)
        if deducted_amt > 0:
            await refund_credits(db, user_id=uid, amount=deducted_amt, feature_name=FEATURE_AI_CONTENT, idempotency_key=idem_key, reason=f"Content generation failed: {str(e)}")
        return GenerateContentResponse(
            success=False,
            response=None,
            error=f"Content generation failed: {str(e)}"
        )


@router.post("/modify", response_model=ModifyContentResponse)
async def modify_content(
    payload: ModifyContentRequest,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db),
):
    """
    Modify previously generated content based on user changes using Playwright Chromium + OptiAI Web.
    """
    existing_response = payload.response.strip()
    user_query = payload.user_query.strip()

    if not existing_response:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Existing response is required for modification."
        )

    if not user_query:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Modification instructions cannot be empty."
        )

    uid = str(current_user.id)
    idem_key = f"ai_mod:{uid}:{uuid.uuid4().hex}"
    deducted_res = await consume_credits_for_feature(
        db,
        user_id=uid,
        feature_key=FEATURE_AI_CONTENT,
        quantity=1,
        idempotency_key=idem_key,
        metadata={"action": "modify", "query_preview": user_query[:80]},
    )
    deducted_amt = deducted_res.get("deducted", 0)

    try:
        logger.info(f"Received content modification request: {user_query[:60]}...")
        updated_text = await gemini_service.modify_content(existing_response, user_query)

        if not updated_text:
            if deducted_amt > 0:
                await refund_credits(db, user_id=uid, amount=deducted_amt, feature_name=FEATURE_AI_CONTENT, idempotency_key=idem_key, reason="Empty response from OptiAI")
            return ModifyContentResponse(
                success=False,
                response=None,
                error="Modification failed: Empty response received from OptiAI."
            )

        return ModifyContentResponse(
            success=True,
            response=updated_text,
            error=None
        )

    except TimeoutError as te:
        logger.error(f"Modification timed out: {te}")
        if deducted_amt > 0:
            await refund_credits(db, user_id=uid, amount=deducted_amt, feature_name=FEATURE_AI_CONTENT, idempotency_key=idem_key, reason="OptiAI timed out")
        return ModifyContentResponse(
            success=False,
            response=None,
            error="OptiAI timed out while modifying content. Please try again."
        )
    except Exception as e:
        logger.error(f"Error during content modification: {e}", exc_info=True)
        if deducted_amt > 0:
            await refund_credits(db, user_id=uid, amount=deducted_amt, feature_name=FEATURE_AI_CONTENT, idempotency_key=idem_key, reason=f"Content modification failed: {str(e)}")
        return ModifyContentResponse(
            success=False,
            response=None,
            error=f"Content modification failed: {str(e)}"
        )


@router.post("/generate-async", response_model=ContentJobCreateResponse)
async def generate_content_async(
    payload: GenerateContentRequest,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db),
):
    """
    Start content generation asynchronously and return a job_id for polling.
    Prevents HTTP/proxy 60s gateway timeouts during long generations.
    """
    user_query = payload.user_query.strip()
    if not user_query:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="User query cannot be empty."
        )

    uid = str(current_user.id)
    idem_key = f"ai_gen_async:{uid}:{uuid.uuid4().hex}"
    deducted_res = await consume_credits_for_feature(
        db,
        user_id=uid,
        feature_key=FEATURE_AI_CONTENT,
        quantity=1,
        idempotency_key=idem_key,
        metadata={"action": "generate_async", "query_preview": user_query[:80]},
    )

    logger.info(f"Queuing async content generation request: {user_query[:60]}...")
    return _enqueue_content_job(
        lambda: gemini_service.generate_content(user_query),
        "Opti AI timed out while generating content. Please try again.",
        db=db,
        user_id=uid,
        deducted_amount=deducted_res.get("deducted", 0),
        idempotency_key=idem_key,
    )


@router.post("/modify-async", response_model=ContentJobCreateResponse)
async def modify_content_async(
    payload: ModifyContentRequest,
    current_user: UserInDB = Depends(get_current_user),
    db: AsyncIOMotorDatabase = Depends(get_db),
):
    """
    Start content modification asynchronously and return a job_id for polling.
    Prevents HTTP/proxy 60s gateway timeouts during long modifications.
    """
    existing_response = payload.response.strip()
    user_query = payload.user_query.strip()

    if not existing_response:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Existing response is required for modification."
        )
    if not user_query:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Modification instructions cannot be empty."
        )

    uid = str(current_user.id)
    idem_key = f"ai_mod_async:{uid}:{uuid.uuid4().hex}"
    deducted_res = await consume_credits_for_feature(
        db,
        user_id=uid,
        feature_key=FEATURE_AI_CONTENT,
        quantity=1,
        idempotency_key=idem_key,
        metadata={"action": "modify_async", "query_preview": user_query[:80]},
    )

    logger.info(f"Queuing async content modification request: {user_query[:60]}...")
    return _enqueue_content_job(
        lambda: gemini_service.modify_content(existing_response, user_query),
        "OptiAI timed out while modifying content. Please try again.",
        db=db,
        user_id=uid,
        deducted_amount=deducted_res.get("deducted", 0),
        idempotency_key=idem_key,
    )


@router.get("/jobs/{job_id}", response_model=ContentJobStatusResponse)
async def get_content_job_status(
    job_id: str,
    current_user: UserInDB = Depends(get_current_user),
):
    """Poll the status and result of an async AI content job."""
    _prune_expired_jobs()
    job = _content_jobs.get(job_id)
    if not job:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Content generation job not found or expired."
        )
    return ContentJobStatusResponse(
        job_id=job["job_id"],
        status=job["status"],
        success=job["success"],
        response=job["response"],
        error=job["error"],
    )


@router.post("/session/start", response_model=SessionStatusResponse)
async def start_browser_session(payload: Optional[SessionStartRequest] = None):
    """
    Initialize or restart the persistent browser session.
    Allows passing headless=False to open visible Chromium for Google authentication.
    """
    try:
        headless = payload.headless if payload is not None else False
        status_info = await gemini_service.start_session(headless=headless)
        return SessionStatusResponse(**status_info)
    except Exception as e:
        logger.error(f"Failed to start browser session: {e}", exc_info=True)
        return SessionStatusResponse(
            success=False,
            status="error",
            is_logged_in=False,
            browser_running=False,
            message=str(e)
        )


@router.get("/session/status", response_model=SessionStatusResponse)
async def get_browser_session_status():
    """
    Check the current status of the Playwright Chromium browser session and OptiAI authentication.
    """
    try:
        status_info = await gemini_service.get_status()
        return SessionStatusResponse(**status_info)
    except Exception as e:
        logger.error(f"Failed to fetch session status: {e}", exc_info=True)
        return SessionStatusResponse(
            success=False,
            status="error",
            is_logged_in=False,
            browser_running=False,
            message=str(e)
        )


@router.post("/session/close", response_model=SessionStatusResponse)
async def close_browser_session():
    """
    Gracefully close the browser session.
    """
    try:
        await gemini_service.close()
        return SessionStatusResponse(
            success=True,
            status="idle",
            is_logged_in=False,
            browser_running=False,
            message="Browser session closed successfully."
        )
    except Exception as e:
        logger.error(f"Failed to close session: {e}", exc_info=True)
        return SessionStatusResponse(
            success=False,
            status="error",
            is_logged_in=False,
            browser_running=False,
            message=str(e)
        )
