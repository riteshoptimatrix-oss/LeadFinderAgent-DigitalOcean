from fastapi import APIRouter, HTTPException, status, Request
from typing import Optional, Dict, Any, Callable, Awaitable
import asyncio
import time
import uuid
import logging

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
) -> None:
    """Runs a Gemini content generation/modification task in the background."""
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
    asyncio.create_task(_execute_content_job(job_id, runner, timeout_message))
    return ContentJobCreateResponse(job_id=job_id, status="pending")


@router.post("/generate", response_model=GenerateContentResponse)
async def generate_content(payload: GenerateContentRequest):
    
    user_query = payload.user_query.strip()
    if not user_query:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="User query cannot be empty."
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

        return GenerateContentResponse(
            success=True,
            response=result_text,
            error=None
        )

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
async def modify_content(payload: ModifyContentRequest):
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

    try:
        logger.info(f"Received content modification request: {user_query[:60]}...")
        updated_text = await gemini_service.modify_content(existing_response, user_query)

        if not updated_text:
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
async def generate_content_async(payload: GenerateContentRequest):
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

    logger.info(f"Queuing async content generation request: {user_query[:60]}...")
    return _enqueue_content_job(
        lambda: gemini_service.generate_content(user_query),
        "Opti AI timed out while generating content. Please try again.",
    )


@router.post("/modify-async", response_model=ContentJobCreateResponse)
async def modify_content_async(payload: ModifyContentRequest):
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

    logger.info(f"Queuing async content modification request: {user_query[:60]}...")
    return _enqueue_content_job(
        lambda: gemini_service.modify_content(existing_response, user_query),
        "OptiAI timed out while modifying content. Please try again.",
    )


@router.get("/jobs/{job_id}", response_model=ContentJobStatusResponse)
async def get_content_job_status(job_id: str):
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
