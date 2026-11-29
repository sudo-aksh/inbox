"""Shared HTTP retry, OAuth token refresh, parsing, and thread upsert helpers for plugins."""

from datetime import datetime, timezone
import html
import re
import time
from typing import Any, Optional

import httpx
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import EmailAccount, Thread
from app.services.crypto import decrypt_token, encrypt_token

_HTML_HREF_RE = re.compile(r'href\s*=\s*["\'](https?://[^"\']+)["\']', re.IGNORECASE)
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_HTML_IGNORE_RE = re.compile(r"<(script|style)\b[^>]*>.*?</\1>", re.IGNORECASE | re.DOTALL)


def refresh_access_token(db: Session, account: EmailAccount) -> str:
    """Refresh an expired OAuth access token and persist the encrypted replacement."""
    if not account.refresh_token_enc:
        raise RuntimeError("Account has no refresh token; reconnect required.")
    refresh_token = decrypt_token(account.refresh_token_enc)
    settings = get_settings()

    with httpx.Client(timeout=15.0) as http:
        if account.provider == "gmail":
            res = http.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "client_id": settings.GOOGLE_CLIENT_ID,
                    "client_secret": settings.GOOGLE_CLIENT_SECRET,
                    "refresh_token": refresh_token,
                    "grant_type": "refresh_token",
                },
            )
        else:
            res = http.post(
                "https://login.microsoftonline.com/common/oauth2/v2.0/token",
                data={
                    "client_id": settings.MICROSOFT_CLIENT_ID,
                    "client_secret": settings.MICROSOFT_CLIENT_SECRET,
                    "refresh_token": refresh_token,
                    "grant_type": "refresh_token",
                },
            )
        res.raise_for_status()
        new_access = res.json()["access_token"]

    account.access_token_enc = encrypt_token(new_access)
    db.commit()
    return new_access


def http_request_with_refresh(
    http: httpx.Client,
    db: Session,
    account: EmailAccount,
    method: str,
    url: str,
    headers: dict[str, str],
    *,
    params: Optional[dict[str, Any]] = None,
    json_body: Optional[dict[str, Any]] = None,
) -> tuple[httpx.Response, dict[str, str]]:
    """Execute an HTTP request with automatic OAuth token refresh on 401 and backoff on 429/503."""
    for attempt in range(4):
        res = http.request(method, url, params=params, json=json_body, headers=headers)
        if res.status_code == 401 and account.refresh_token_enc:
            access_token = refresh_access_token(db, account)
            headers = {"Authorization": f"Bearer {access_token}"}
            res = http.request(method, url, params=params, json=json_body, headers=headers)
        if res.status_code in (429, 503) and attempt < 3:
            retry_after = res.headers.get("Retry-After")
            delay = (
                float(retry_after)
                if retry_after and retry_after.isdigit()
                else float(2**attempt)
            )
            time.sleep(min(delay, 10.0))
            continue
        return res, headers
    return res, headers


def clean_str(value: Optional[str], max_len: Optional[int] = None) -> str:
    """Strip NUL bytes (rejected by PostgreSQL) and optionally clamp length."""
    cleaned = (value or "").replace("\x00", "")
    if max_len is not None and len(cleaned) > max_len:
        return cleaned[:max_len]
    return cleaned


def ensure_utc(dt: datetime) -> datetime:
    """Normalize naive datetimes (e.g. from SQLite) to UTC-aware for safe comparison."""
    return (
        dt.replace(tzinfo=timezone.utc)
        if dt.tzinfo is None
        else dt.astimezone(timezone.utc)
    )


def parse_sender(raw_from: str) -> tuple[str, str]:
    """Extract (sender_name, sender_email) from an RFC-2822 From header."""
    match = re.match(r'^\s*"?([^"<]+?)"?\s*<([^>]+)>\s*$', raw_from or "")
    if match:
        return match.group(1).strip(), match.group(2).strip()
    cleaned = (raw_from or "").strip("<> ").strip()
    return cleaned or "Unknown Sender", cleaned or "unknown@example.com"


def html_to_text_and_links(raw_html: str) -> tuple[str, list[str]]:
    """Strip HTML tags to readable text and collect href URLs."""
    links = _HTML_HREF_RE.findall(raw_html or "")
    cleaned = _HTML_IGNORE_RE.sub(" ", raw_html or "")
    cleaned = re.sub(r"<(br|p|div|li|tr)\b[^>]*>", "\n", cleaned, flags=re.IGNORECASE)
    cleaned = _HTML_TAG_RE.sub(" ", cleaned)
    cleaned = html.unescape(cleaned)
    cleaned = re.sub(r"[ \t]+", " ", cleaned)
    cleaned = re.sub(r"\n\s*\n+", "\n", cleaned).strip()
    return cleaned, links


def upsert_thread(
    db: Session,
    thread_id: str,
    user_id: str,
    subject: str,
    received_at: datetime,
) -> Thread:
    """Create or update Thread.updated_at safely."""
    clean_subject = clean_str(subject, 500) or "(No Subject)"
    thread = db.query(Thread).filter(Thread.id == thread_id).first()
    if not thread:
        thread = Thread(
            id=thread_id,
            user_id=user_id,
            subject=clean_subject,
            updated_at=received_at,
        )
        db.add(thread)
        db.flush()
    elif ensure_utc(received_at) > ensure_utc(thread.updated_at):
        thread.updated_at = received_at
    return thread
