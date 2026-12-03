"""Internal service-to-service authentication for Express -> FastAPI requests."""

import hmac
from fastapi import Header, HTTPException, Request, status

from app.config import get_settings
from app.rate_limit import extract_client_ip


def verify_internal_auth(
    request: Request,
    x_internal_auth: str | None = Header(default=None, alias="X-Internal-Auth"),
) -> None:
    """Verify shared HMAC secret header with UTF-8 encoding and failed-auth IP rate limiting."""
    settings = getattr(request.app.state, "settings", None) or get_settings()
    rate_limiter = getattr(request.app.state, "rate_limiter", None)
    client_ip = extract_client_ip(request, settings.app_env)
    fail_key = f"auth_fail:{client_ip}"

    if rate_limiter is not None:
        limited, retry_after = rate_limiter.is_limited(
            fail_key,
            limit=settings.ai_auth_fail_ip_rpm,
            window_seconds=60,
        )
        if limited:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed authentication attempts",
                headers={"Retry-After": str(retry_after)},
            )

    secret = settings.internal_service_secret or ""
    is_valid = bool(
        x_internal_auth
        and secret
        and hmac.compare_digest(
            x_internal_auth.encode("utf-8"),
            secret.encode("utf-8"),
        )
    )

    if not is_valid:
        if rate_limiter is not None:
            allowed, retry_after = rate_limiter.allow(
                fail_key,
                limit=settings.ai_auth_fail_ip_rpm,
                window_seconds=60,
            )
            if not allowed:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many failed authentication attempts",
                    headers={"Retry-After": str(retry_after)},
                )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing internal service authentication",
        )
