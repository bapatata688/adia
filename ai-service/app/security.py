"""Internal service-to-service authentication for Express -> FastAPI requests."""

import hmac
from fastapi import Header, HTTPException, status

from app.config import get_settings


def verify_internal_auth(
    x_internal_auth: str | None = Header(default=None, alias="X-Internal-Auth"),
) -> None:
    """Verify shared HMAC secret header so untrusted callers cannot forge user_id."""
    settings = get_settings()
    if not x_internal_auth or not hmac.compare_digest(
        x_internal_auth, settings.internal_service_secret
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing internal service authentication",
        )
