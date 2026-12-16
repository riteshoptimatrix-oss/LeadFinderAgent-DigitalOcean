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
)
from app.services.credit_pricing_service import (
    consume_credits_for_feature,
    validate_credits_for_feature,
)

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
    idempotency_key: Optional[str] = None,
    action_label: str = "generate_async",
    query_preview: str = "",
) -> None:
    """Runs a Opti AI content generation/modification task in the background and deducts credits only after response arrives."""
    job = _content_jobs.get(job_id)
    if not job:
        return
    job["status"] = "running"
    job["updated_at"] = time.monotonic()

    try:
        result_text = await asyncio.wait_for(runner(), timeout=135)
        if not result_text:
            job.update({
                "status": "failed",
                "success": False,
                "response": None,
                "error": "Extraction failed: Empty response received from OptiAI.",
                "updated_at": time.monotonic(),
            })
        else:
            if db is not None and user_id:
                await consume_credits_for_feature(
                    db,
                    user_id=user_id,
                    feature_key=FEATURE_AI_CONTENT,
                    quantity=1,
                    operation_id=job_id,
                    idempotency_key=idempotency_key,
                    metadata={"action": action_label, "query_preview": query_preview},
                )
            job.update({
                "status": "completed",
                "success": True,
                "response": result_text,
                "error": None,
                "updated_at": time.monotonic(),
            })
    except (TimeoutError, asyncio.TimeoutError) as te:
        logger.error(f"Async job {job_id} timed out: {te}")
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
    idempotency_key: Optional[str] = None,
    action_label: str = "generate_async",
    query_preview: str = "",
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
            idempotency_key=idempotency_key,
            action_label=action_label,
            query_preview=query_preview,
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
    await validate_credits_for_feature(
        db,
        user_id=uid,
        feature_key=FEATURE_AI_CONTENT,
        quantity=1,
    )

    try:
        logger.info(f"Received content generation request: {user_query[:60]}...")
        result_text = await gemini_service.generate_content(user_query)
        
        if not result_text:
            return GenerateContentResponse(
                success=False,
                response=None,
                error="Extraction failed: Empty response received from OptiAI."
            )

        await consume_credits_for_feature(
            db,
            user_id=uid,
            feature_key=FEATURE_AI_CONTENT,
            quantity=1,
            idempotency_key=idem_key,
            metadata={"action": "generate", "query_preview": user_query[:80]},
        )

        return GenerateContentResponse(
            success=True,
            response=result_text,
            error=None
        )

    except HTTPException:
        raise
    except TimeoutError as te:
        logger.error(f"Generation timed out: {te}")
        return GenerateContentResponse(
            success=False,
            response=None,
            error="Opti AI timed out while generating content. Please try again."
        )
    except Exception as e:
        logger.error(f"Error during content generation: {e}", exc_info=True)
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
    await validate_credits_for_feature(
        db,
        user_id=uid,
        feature_key=FEATURE_AI_CONTENT,
        quantity=1,
    )

    try:
        logger.info(f"Received content modification request: {user_query[:60]}...")
        updated_text = await gemini_service.modify_content(existing_response, user_query)

        if not updated_text:
            return ModifyContentResponse(
                success=False,
                response=None,
                error="Modification failed: Empty response received from OptiAI."
            )

        await consume_credits_for_feature(
            db,
            user_id=uid,
            feature_key=FEATURE_AI_CONTENT,
            quantity=1,
            idempotency_key=idem_key,
            metadata={"action": "modify", "query_preview": user_query[:80]},
        )

        return ModifyContentResponse(
            success=True,
            response=updated_text,
            error=None
        )

    except HTTPException:
        raise
    except TimeoutError as te:
        logger.error(f"Modification timed out: {te}")
        return ModifyContentResponse(
            success=False,
            response=None,
            error="OptiAI timed out while modifying content. Please try again."
        )
    except Exception as e:
        logger.error(f"Error during content modification: {e}", exc_info=True)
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
    await validate_credits_for_feature(
        db,
        user_id=uid,
        feature_key=FEATURE_AI_CONTENT,
        quantity=1,
    )

    logger.info(f"Queuing async content generation request: {user_query[:60]}...")
    return _enqueue_content_job(
        lambda: gemini_service.generate_content(user_query),
        "Opti AI timed out while generating content. Please try again.",
        db=db,
        user_id=uid,
        idempotency_key=idem_key,
        action_label="generate_async",
        query_preview=user_query[:80],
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
    await validate_credits_for_feature(
        db,
        user_id=uid,
        feature_key=FEATURE_AI_CONTENT,
        quantity=1,
    )

    logger.info(f"Queuing async content modification request: {user_query[:60]}...")
    return _enqueue_content_job(
        lambda: gemini_service.modify_content(existing_response, user_query),
        "OptiAI timed out while modifying content. Please try again.",
        db=db,
        user_id=uid,
        idempotency_key=idem_key,
        action_label="modify_async",
        query_preview=user_query[:80],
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
async def start_browser_session(
    payload: Optional[SessionStartRequest] = None,
    current_user: UserInDB = Depends(get_current_user),
):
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
async def get_browser_session_status(
    current_user: UserInDB = Depends(get_current_user),
):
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
async def close_browser_session(
    current_user: UserInDB = Depends(get_current_user),
):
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
