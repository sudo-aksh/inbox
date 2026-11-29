"""Fernet symmetric encryption helpers for OAuth tokens at rest."""

import base64
import hashlib
from typing import Optional

from cryptography.fernet import Fernet, InvalidToken

from app.config import get_settings


def _get_fernet() -> Optional[Fernet]:
    """Build a Fernet instance from TOKEN_ENCRYPTION_KEY if configured."""
    key = get_settings().TOKEN_ENCRYPTION_KEY.strip()
    if not key:
        return None
    try:
        return Fernet(key.encode("utf-8"))
    except ValueError:
        digest = hashlib.sha256(key.encode("utf-8")).digest()
        return Fernet(base64.urlsafe_b64encode(digest))


def is_encryption_configured() -> bool:
    """Return True when TOKEN_ENCRYPTION_KEY is configured."""
    return _get_fernet() is not None


def encrypt_token(raw_token: str) -> str:
    """Encrypt an OAuth token at rest using Fernet."""
    fernet = _get_fernet()
    if not fernet:
        raise RuntimeError(
            "TOKEN_ENCRYPTION_KEY must be configured in .env before storing live OAuth tokens."
        )
    return fernet.encrypt(raw_token.encode("utf-8")).decode("utf-8")


def decrypt_token(encrypted_token: str) -> str:
    """Decrypt a stored OAuth token."""
    fernet = _get_fernet()
    if not fernet:
        raise RuntimeError("TOKEN_ENCRYPTION_KEY is not configured.")
    try:
        return fernet.decrypt(encrypted_token.encode("utf-8")).decode("utf-8")
    except InvalidToken as exc:
        raise RuntimeError("Stored OAuth token could not be decrypted.") from exc
