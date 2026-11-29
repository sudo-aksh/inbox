"""OAuth 2.0 flows, token encryption re-exports, and provider plugin dispatch."""

import hashlib
import threading
from typing import Any, Optional
from urllib.parse import urlencode

from google.auth.transport import requests as google_auth_requests
from google.oauth2 import id_token as google_id_token
import httpx
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import EmailAccount, Message
from app.services.crypto import decrypt_token, encrypt_token, is_encryption_configured
from app.services.providers import (
    extract_gmail_message_id,
    extract_gmail_thread_id,
    get_provider_plugin,
)

GOOGLE_SSO_SCOPES = [
    "openid",
    "email",
    "profile",
]

GMAIL_READONLY_SCOPES = [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
]

GMAIL_SCOPES = [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.modify",
    "https://www.googleapis.com/auth/gmail.compose",
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/userinfo.email",
    "https://www.googleapis.com/auth/userinfo.profile",
]

OUTLOOK_READONLY_SCOPES = [
    "offline_access",
    "User.Read",
    "Mail.Read",
]

OUTLOOK_SCOPES = [
    "offline_access",
    "User.Read",
    "Mail.Read",
    "Mail.ReadWrite",
    "Mail.Send",
]


def _build_google_oauth_url(
    state: str,
    scopes: list[str],
    redirect_uri: str,
    *,
    offline: bool = True,
    prompt: str = "consent",
) -> tuple[str, list[str]]:
    """Construct a Google OAuth 2.0 authorization URL."""
    settings = get_settings()
    if not settings.GOOGLE_CLIENT_ID:
        raise RuntimeError("GOOGLE_CLIENT_ID is not configured.")
    params = {
        "client_id": settings.GOOGLE_CLIENT_ID,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": " ".join(scopes),
        "state": state,
        "prompt": prompt,
    }
    if offline:
        params["access_type"] = "offline"
    return f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}", scopes


def build_gmail_auth_url(state: str, read_only: bool = False) -> tuple[str, list[str]]:
    """Construct least-privilege Google OAuth authorization URL for mailbox access."""
    settings = get_settings()
    scopes = GMAIL_READONLY_SCOPES if read_only else GMAIL_SCOPES
    return _build_google_oauth_url(state, scopes, settings.GOOGLE_REDIRECT_URI)


def build_google_login_url(
    state: str, include_gmail: bool = False, read_only: bool = False
) -> tuple[str, list[str]]:
    """Construct Google Sign-In OAuth URL (optionally requesting Gmail sync scopes)."""
    settings = get_settings()
    if include_gmail:
        scopes = GMAIL_READONLY_SCOPES if read_only else GMAIL_SCOPES
        return _build_google_oauth_url(
            state,
            scopes,
            settings.google_login_redirect_uri,
            offline=True,
            prompt="consent",
        )
    return _build_google_oauth_url(
        state,
        GOOGLE_SSO_SCOPES,
        settings.google_login_redirect_uri,
        offline=False,
        prompt="select_account",
    )


def build_outlook_auth_url(state: str, read_only: bool = False) -> tuple[str, list[str]]:
    """Construct least-privilege Microsoft Graph OAuth authorization URL."""
    settings = get_settings()
    if not settings.MICROSOFT_CLIENT_ID:
        raise RuntimeError("MICROSOFT_CLIENT_ID is not configured.")
    scopes = OUTLOOK_READONLY_SCOPES if read_only else OUTLOOK_SCOPES
    params = {
        "client_id": settings.MICROSOFT_CLIENT_ID,
        "redirect_uri": settings.MICROSOFT_REDIRECT_URI,
        "response_type": "code",
        "response_mode": "query",
        "scope": " ".join(scopes),
        "state": state,
    }
    return (
        f"https://login.microsoftonline.com/common/oauth2/v2.0/authorize?{urlencode(params)}",
        scopes,
    )


def exchange_gmail_code(code: str, redirect_uri: Optional[str] = None) -> dict[str, Any]:
    """Exchange Google OAuth authorization code for tokens and verified user profile."""
    settings = get_settings()
    if not settings.GOOGLE_CLIENT_ID or not settings.GOOGLE_CLIENT_SECRET:
        raise RuntimeError("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set.")
    with httpx.Client(timeout=15.0) as http:
        token_res = http.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": settings.GOOGLE_CLIENT_ID.strip(),
                "client_secret": settings.GOOGLE_CLIENT_SECRET.strip(),
                "redirect_uri": (redirect_uri or settings.GOOGLE_REDIRECT_URI).strip(),
                "grant_type": "authorization_code",
            },
        )
        if token_res.is_error:
            raise RuntimeError(
                f"Google token error ({token_res.status_code}): {token_res.text}"
            )
        tokens = token_res.json()

        access_token = tokens["access_token"]
        profile_res = http.get(
            "https://www.googleapis.com/oauth2/v2/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        profile_res.raise_for_status()
        profile = profile_res.json()

    return {
        "email_address": profile["email"],
        "display_name": profile.get("name") or profile["email"],
        "verified_email": bool(profile.get("verified_email", False)),
        "access_token": access_token,
        "refresh_token": tokens.get("refresh_token"),
    }


def verify_google_id_token(credential: str) -> dict[str, Any]:
    """Cryptographically verify a Google Sign-In ID token against GOOGLE_CLIENT_ID."""
    settings = get_settings()
    if not settings.GOOGLE_CLIENT_ID:
        raise RuntimeError("GOOGLE_CLIENT_ID is not configured.")
    idinfo = google_id_token.verify_oauth2_token(
        credential,
        google_auth_requests.Request(),
        settings.GOOGLE_CLIENT_ID,
    )
    email = (idinfo.get("email") or "").strip().lower()
    if not email or not idinfo.get("email_verified"):
        raise ValueError("Google account email is missing or unverified.")
    return {
        "email_address": email,
        "display_name": (idinfo.get("name") or email).strip(),
        "verified_email": True,
    }


def exchange_outlook_code(code: str) -> dict[str, Any]:
    """Exchange Microsoft OAuth authorization code for tokens and user profile."""
    settings = get_settings()
    if not settings.MICROSOFT_CLIENT_ID or not settings.MICROSOFT_CLIENT_SECRET:
        raise RuntimeError("MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET must be set.")
    with httpx.Client(timeout=15.0) as http:
        token_res = http.post(
            "https://login.microsoftonline.com/common/oauth2/v2.0/token",
            data={
                "code": code,
                "client_id": settings.MICROSOFT_CLIENT_ID,
                "client_secret": settings.MICROSOFT_CLIENT_SECRET,
                "redirect_uri": settings.MICROSOFT_REDIRECT_URI,
                "grant_type": "authorization_code",
            },
        )
        token_res.raise_for_status()
        tokens = token_res.json()

        access_token = tokens["access_token"]
        profile_res = http.get(
            "https://graph.microsoft.com/v1.0/me",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        profile_res.raise_for_status()
        profile = profile_res.json()

    email_addr = profile.get("mail") or profile.get("userPrincipalName") or ""
    return {
        "email_address": email_addr,
        "display_name": profile.get("displayName") or email_addr,
        "access_token": access_token,
        "refresh_token": tokens.get("refresh_token"),
    }


_SYNC_LOCKS_GUARD = threading.Lock()
_ACCOUNT_SYNC_LOCKS: dict[str, threading.Lock] = {}


def _get_account_sync_lock(account_id: str) -> threading.Lock:
    """Return a per-account lock so concurrent syncs do not collide on inserts."""
    with _SYNC_LOCKS_GUARD:
        lock = _ACCOUNT_SYNC_LOCKS.get(account_id)
        if lock is None:
            lock = threading.Lock()
            _ACCOUNT_SYNC_LOCKS[account_id] = lock
        return lock


def sync_account_details(
    db: Session, account: EmailAccount, limit: Optional[int] = None
) -> dict[str, Any]:
    """Sync messages from a connected provider plugin and return reconciliation metrics."""
    if account.is_demo:
        return {"synced_messages": 0, "removed_messages": 0}
    if not account.access_token_enc:
        raise RuntimeError("Account is missing OAuth credentials.")

    plugin = get_provider_plugin(account.provider)
    if not plugin:
        return {"synced_messages": 0, "removed_messages": 0}

    effective_limit = limit if limit and limit > 0 else None
    with _get_account_sync_lock(account.id):
        access_token = decrypt_token(account.access_token_enc)
        user_tag = hashlib.sha1(account.user_id.encode("utf-8")).hexdigest()[:8]
        if hasattr(plugin, "sync_messages_with_stats"):
            return plugin.sync_messages_with_stats(  # type: ignore[attr-defined]
                db,
                account,
                user_tag=user_tag,
                access_token=access_token,
                limit=effective_limit,
            )
        synced = plugin.sync_messages(
            db,
            account,
            user_tag=user_tag,
            access_token=access_token,
            limit=effective_limit,
        )
        return {"synced_messages": synced, "removed_messages": 0}


def sync_account_messages(
    db: Session, account: EmailAccount, limit: Optional[int] = None
) -> int:
    """Sync messages from a connected provider plugin into the local database."""
    return int(sync_account_details(db, account, limit=limit)["synced_messages"])


def sync_message_status_to_provider(
    db: Session,
    account: EmailAccount,
    msg: Message,
    *,
    is_read: Optional[bool] = None,
    is_archived: Optional[bool] = None,
    is_deleted: Optional[bool] = None,
    is_spam: Optional[bool] = None,
    is_starred: Optional[bool] = None,
) -> tuple[bool, Optional[str]]:
    """Push read/archive/trash/spam/star changes back to the connected provider plugin."""
    if account.is_demo or not account.access_token_enc:
        return False, None
    plugin = get_provider_plugin(account.provider)
    if not plugin:
        return False, None
    access_token = decrypt_token(account.access_token_enc)
    return plugin.sync_message_status(
        db,
        account,
        msg,
        access_token=access_token,
        is_read=is_read,
        is_archived=is_archived,
        is_deleted=is_deleted,
        is_spam=is_spam,
        is_starred=is_starred,
    )


def download_gmail_attachment(
    db: Session,
    account: EmailAccount,
    msg: Message,
    filename: str,
    content_type: str = "application/octet-stream",
    attachment_id: Optional[str] = None,
    attachment_index: Optional[int] = None,
) -> tuple[bytes, str, str]:
    """Download attachment bytes through the connected provider plugin."""
    if account.is_demo or not account.access_token_enc:
        raise RuntimeError(
            "Live OAuth credentials are required to download attachments."
        )
    plugin = get_provider_plugin(account.provider)
    if not plugin:
        raise RuntimeError(
            f"Attachment download is not supported for {account.provider} accounts yet."
        )
    access_token = decrypt_token(account.access_token_enc)
    return plugin.download_attachment(
        db,
        account,
        msg,
        access_token=access_token,
        filename=filename,
        content_type=content_type,
        attachment_id=attachment_id,
        attachment_index=attachment_index,
    )


def send_via_provider(
    db: Session,
    account: EmailAccount,
    recipient_email: str,
    subject: str,
    body_text: str,
    gmail_thread_id: Optional[str] = None,
) -> Optional[str]:
    """Send an email through the connected live provider plugin."""
    if account.is_demo:
        return None
    if not account.access_token_enc:
        raise RuntimeError("Live account is missing OAuth credentials.")
    plugin = get_provider_plugin(account.provider)
    if not plugin:
        return None
    access_token = decrypt_token(account.access_token_enc)
    return plugin.send_message(
        db,
        account,
        access_token=access_token,
        recipient_email=recipient_email,
        subject=subject,
        body_text=body_text,
        gmail_thread_id=gmail_thread_id,
    )


__all__ = [
    "GMAIL_READONLY_SCOPES",
    "GMAIL_SCOPES",
    "GOOGLE_SSO_SCOPES",
    "OUTLOOK_READONLY_SCOPES",
    "OUTLOOK_SCOPES",
    "build_gmail_auth_url",
    "build_google_login_url",
    "build_outlook_auth_url",
    "decrypt_token",
    "download_gmail_attachment",
    "encrypt_token",
    "exchange_gmail_code",
    "exchange_outlook_code",
    "extract_gmail_message_id",
    "extract_gmail_thread_id",
    "is_encryption_configured",
    "send_via_provider",
    "sync_account_details",
    "sync_account_messages",
    "sync_message_status_to_provider",
    "verify_google_id_token",
]
