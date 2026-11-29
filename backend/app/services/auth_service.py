"""Password hashing (PBKDF2-SHA256), HS256 JWT tokens, and signed OAuth state."""

import base64
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
from typing import Any, Optional

from email_validator import EmailNotValidError, caching_resolver, validate_email

from app.config import get_settings

_dns_resolver = None


def _get_dns_resolver():
    """Return a shared caching DNS resolver with a bounded 3s lookup timeout."""
    global _dns_resolver
    if _dns_resolver is None:
        _dns_resolver = caching_resolver(timeout=3.0)
    return _dns_resolver


def validate_real_email(raw_email: str, *, check_deliverability: Optional[bool] = None) -> str:
    """Validate email syntax and domain MX/deliverability; return normalized lowercase address."""
    settings = get_settings()
    deliverability = (
        settings.EMAIL_CHECK_DELIVERABILITY
        if check_deliverability is None
        else check_deliverability
    )
    try:
        info = validate_email(
            raw_email.strip(),
            check_deliverability=deliverability,
            dns_resolver=_get_dns_resolver() if deliverability else None,
        )
    except EmailNotValidError as exc:
        raise ValueError(str(exc)) from exc
    return info.normalized.lower()


def hash_password(password: str) -> str:
    """Hash a plaintext password using PBKDF2-HMAC-SHA256 with a random salt."""
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return f"pbkdf2_sha256${base64.urlsafe_b64encode(salt).decode()}${base64.urlsafe_b64encode(dk).decode()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a plaintext password against its stored PBKDF2 hash."""
    try:
        scheme, salt_b64, dk_b64 = stored_hash.split("$", 2)
        if scheme != "pbkdf2_sha256":
            return False
        salt = base64.urlsafe_b64decode(salt_b64.encode())
        expected = base64.urlsafe_b64decode(dk_b64.encode())
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode((segment + padding).encode("ascii"))


def _sign_jwt(payload: dict[str, Any]) -> str:
    settings = get_settings()
    header = {"alg": "HS256", "typ": "JWT"}
    signing_input = (
        f"{_b64url_encode(json.dumps(header, separators=(',', ':')).encode())}."
        f"{_b64url_encode(json.dumps(payload, separators=(',', ':')).encode())}"
    )
    sig = hmac.new(
        settings.AUTH_SECRET_KEY.encode("utf-8"),
        signing_input.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return f"{signing_input}.{_b64url_encode(sig)}"


def _verify_jwt(token: str) -> Optional[dict[str, Any]]:
    settings = get_settings()
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        header_b64, payload_b64, sig_b64 = parts
        signing_input = f"{header_b64}.{payload_b64}"
        expected_sig = hmac.new(
            settings.AUTH_SECRET_KEY.encode("utf-8"),
            signing_input.encode("ascii"),
            hashlib.sha256,
        ).digest()
        actual_sig = _b64url_decode(sig_b64)
        if not hmac.compare_digest(expected_sig, actual_sig):
            return None
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(datetime.now(timezone.utc).timestamp()):
            return None
        return payload
    except Exception:
        return None


def create_access_token(user_id: str, email: str) -> str:
    """Create a signed HS256 JWT token for an authenticated user."""
    settings = get_settings()
    now = datetime.now(timezone.utc)
    exp = now + timedelta(hours=settings.AUTH_TOKEN_EXPIRE_HOURS)
    return _sign_jwt(
        {
            "typ": "access",
            "sub": user_id,
            "email": email,
            "iat": int(now.timestamp()),
            "exp": int(exp.timestamp()),
        }
    )


def decode_access_token(token: str) -> Optional[dict[str, Any]]:
    """Verify signature, type, and expiration of an access JWT token."""
    payload = _verify_jwt(token)
    if not payload or payload.get("typ", "access") != "access":
        return None
    return payload


def create_oauth_state_token(
    user_id: str, provider: str, redirect_to_frontend: bool = False
) -> str:
    """Create a 15-minute signed OAuth state token binding callback to user_id."""
    now = datetime.now(timezone.utc)
    exp = now + timedelta(minutes=15)
    return _sign_jwt(
        {
            "typ": "oauth_state",
            "sub": user_id,
            "provider": provider,
            "redirect": redirect_to_frontend,
            "nonce": _b64url_encode(os.urandom(8)),
            "iat": int(now.timestamp()),
            "exp": int(exp.timestamp()),
        }
    )


def decode_oauth_state_token(
    state: str, expected_provider: str | tuple[str, ...]
) -> Optional[dict[str, Any]]:
    """Verify signed OAuth state token and provider match."""
    allowed = (expected_provider,) if isinstance(expected_provider, str) else expected_provider
    payload = _verify_jwt(state)
    if (
        not payload
        or payload.get("typ") != "oauth_state"
        or payload.get("provider") not in allowed
    ):
        return None
    return payload
