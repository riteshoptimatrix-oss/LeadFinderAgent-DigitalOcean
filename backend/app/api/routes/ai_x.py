from __future__ import annotations

import time
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse
from motor.motor_asyncio import AsyncIOMotorDatabase

from app.core.config import settings
from app.core.datetime_utils import sanitize_mongo_doc
from app.core.exceptions import create_error_response
from app.core.logger import logger
from app.db.database import db_instance, get_db
from app.models.ai_x_api import AIXLeadsExportResponse
from app.services.ai_x_api_service import (
    AIXAuthError,
    ai_x_rate_limiter,
    authenticate_ai_x_request,
    fetch_user_leads_for_ai_x,
    get_client_ip,
    record_ai_x_usage_log,
)

router = APIRouter()


def _resolve_raw_db(db: Optional[AsyncIOMotorDatabase] = None) -> Any:
    if db is not None:
        return getattr(db, "_db", db)
    if db_instance.db is not None:
        return db_instance.db
    fallback = get_db()
    return getattr(fallback, "_db", fallback)


def _ai_x_error_response(
    status_code: int,
    error_code: str,
    message: str,
    *,
    details: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content=create_error_response(
            status_code=status_code,
            error_code=error_code,
            message=message,
            details=details,
        ),
        headers=headers or {},
    )


@router.get("/leads", response_model=AIXLeadsExportResponse)
@router.get("/leads/", response_model=AIXLeadsExportResponse, include_in_schema=False)
async def export_user_leads_ai_x(
    request: Request,
    page: int = Query(1, ge=1, description="1-based page number"),
    limit: int = Query(
        100,
        ge=1,
        le=settings.AI_X_API_MAX_PAGE_LIMIT,
        description="Number of records per page (1-500)",
    ),
    all: bool = Query(False, description="Set true to return all matching user leads in a single response"),
    search: Optional[str] = Query(None, max_length=200, description="Search by business or contact name"),
    category: Optional[str] = Query(None, max_length=200, description="Filter by business category"),
    city: Optional[str] = Query(None, max_length=150, description="Filter by city"),
    state: Optional[str] = Query(None, max_length=150, description="Filter by state"),
    country: Optional[str] = Query(None, max_length=150, description="Filter by country"),
    date_from: Optional[str] = Query(None, max_length=64, description="Start created date (YYYY-MM-DD or ISO-8601)"),
    date_to: Optional[str] = Query(None, max_length=64, description="End created date (YYYY-MM-DD or ISO-8601)"),
    updated_after: Optional[str] = Query(None, max_length=64, description="Fetch leads updated after ISO-8601 timestamp"),
    db: AsyncIOMotorDatabase = Depends(get_db),
) -> Any:
    """
    External integration endpoint for AI_x API.
    Authenticates via `Authorization: Bearer <API_KEY>` and exports ONLY leads
    belonging to the user associated with that API key.
    """
    started_monotonic = time.monotonic()
    raw_db = _resolve_raw_db(db)
    ip_address = get_client_ip(request)
    endpoint = request.url.path
    user_agent = request.headers.get("user-agent")
    rate_limit = max(1, int(getattr(settings, "AI_X_API_RATE_LIMIT_PER_MINUTE", 60) or 60))

    # 1. Authenticate Bearer API key (and check IP rate limit on unauthenticated flood)
    try:
        key_doc, user_doc = await authenticate_ai_x_request(raw_db, request)
    except AIXAuthError as auth_err:
        ip_allowed, rl_limit, rl_remaining, rl_reset, retry_after = ai_x_rate_limiter.check(
            f"ip:{ip_address}", rate_limit
        )
        if not ip_allowed:
            return _ai_x_error_response(
                status.HTTP_429_TOO_MANY_REQUESTS,
                "RATE_LIMIT_EXCEEDED",
                "Rate limit exceeded. Please try again later.",
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(rl_limit),
                    "X-RateLimit-Remaining": "0",
                    "X-RateLimit-Reset": str(rl_reset),
                },
            )
        headers = {"WWW-Authenticate": "Bearer"} if auth_err.status_code == 401 else {}
        return _ai_x_error_response(
            auth_err.status_code,
            auth_err.error_code,
            auth_err.message,
            headers=headers,
        )

    key_id = str(key_doc.get("_id") or "")
    user_id = str(user_doc.get("_id") or user_doc.get("id") or "")

    # 2. Enforce per-API-key rate limit
    allowed, rl_limit, rl_remaining, rl_reset, retry_after = ai_x_rate_limiter.check(
        f"key:{key_id}", rate_limit
    )
    rl_headers = {
        "X-RateLimit-Limit": str(rl_limit),
        "X-RateLimit-Remaining": str(rl_remaining),
        "X-RateLimit-Reset": str(rl_reset),
    }

    sanitized_params = {
        k: v
        for k, v in {
            "page": page,
            "limit": limit,
            "all": True if all else None,
            "search": search,
            "category": category,
            "city": city,
            "state": state,
            "country": country,
            "date_from": date_from,
            "date_to": date_to,
            "updated_after": updated_after,
        }.items()
        if v is not None
    }

    if not allowed:
        elapsed_ms = (time.monotonic() - started_monotonic) * 1000.0
        await record_ai_x_usage_log(
            raw_db,
            user_id=user_id,
            api_key_id=key_id,
            endpoint=endpoint,
            request_method=request.method,
            request_status=status.HTTP_429_TOO_MANY_REQUESTS,
            leads_exported=0,
            ip_address=ip_address,
            user_agent=user_agent,
            query_params=sanitized_params,
            duration_ms=elapsed_ms,
        )
        return _ai_x_error_response(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "RATE_LIMIT_EXCEEDED",
            "Rate limit exceeded. Please try again later.",
            headers={**rl_headers, "Retry-After": str(retry_after)},
        )

    # 3. Query & map leads strictly isolated to the authenticated user
    try:
        result = await fetch_user_leads_for_ai_x(
            raw_db,
            user_doc,
            page=page,
            limit=limit,
            fetch_all=all,
            search=search,
            category=category,
            city=city,
            state=state,
            country=country,
            date_from=date_from,
            date_to=date_to,
            updated_after=updated_after,
        )
    except HTTPException as http_exc:
        elapsed_ms = (time.monotonic() - started_monotonic) * 1000.0
        await record_ai_x_usage_log(
            raw_db,
            user_id=user_id,
            api_key_id=key_id,
            endpoint=endpoint,
            request_method=request.method,
            request_status=http_exc.status_code,
            leads_exported=0,
            ip_address=ip_address,
            user_agent=user_agent,
            query_params=sanitized_params,
            duration_ms=elapsed_ms,
        )
        err_code = "VALIDATION_ERROR" if http_exc.status_code == 422 else "BAD_REQUEST"
        return _ai_x_error_response(
            http_exc.status_code,
            err_code,
            str(http_exc.detail),
            headers=rl_headers,
        )
    except Exception as exc:
        elapsed_ms = (time.monotonic() - started_monotonic) * 1000.0
        logger.error(f"[AI_X_API] Unexpected error exporting leads for user_id={user_id}: {type(exc).__name__}")
        await record_ai_x_usage_log(
            raw_db,
            user_id=user_id,
            api_key_id=key_id,
            endpoint=endpoint,
            request_method=request.method,
            request_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            leads_exported=0,
            ip_address=ip_address,
            user_agent=user_agent,
            query_params=sanitized_params,
            duration_ms=elapsed_ms,
        )
        return _ai_x_error_response(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "INTERNAL_ERROR",
            "Internal server error while exporting leads.",
            headers=rl_headers,
        )

    elapsed_ms = (time.monotonic() - started_monotonic) * 1000.0
    exported_count = len(result.data)
    await record_ai_x_usage_log(
        raw_db,
        user_id=user_id,
        api_key_id=key_id,
        endpoint=endpoint,
        request_method=request.method,
        request_status=status.HTTP_200_OK,
        leads_exported=exported_count,
        ip_address=ip_address,
        user_agent=user_agent,
        query_params=sanitized_params,
        duration_ms=elapsed_ms,
    )

    return JSONResponse(
        status_code=status.HTTP_200_OK,
        content=sanitize_mongo_doc(result.model_dump()),
        headers=rl_headers,
    )
