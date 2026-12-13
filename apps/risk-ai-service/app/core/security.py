"""Internal service authentication for FastAPI endpoints."""

import hmac
from fastapi import Depends, Header, HTTPException, status

from app.core.config import Settings, get_settings


def verify_internal_service_token(
    authorization: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> None:
    """Require a valid internal Bearer token for service-to-service endpoints."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing internal service Bearer token",
        )
    token = authorization[len("Bearer ") :].strip()
    if not hmac.compare_digest(token, settings.internal_service_token):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid internal service token",
        )
