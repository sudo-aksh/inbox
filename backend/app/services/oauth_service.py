"""OAuth 2.0 flows, Fernet token encryption, live mailbox sync, and live provider send."""

import base64
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import parsedate_to_datetime
import hashlib
import re
from typing import Any, Optional
from urllib.parse import urlencode

from cryptography.fernet import Fernet, InvalidToken
from google.auth.transport import requests as google_auth_requests
from google.oauth2 import id_token as google_id_token
import httpx
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import EmailAccount, Message, Thread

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
    "Mail.Send",
]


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
            state, scopes, settings.google_login_redirect_uri, offline=True, prompt="consent"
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


def _refresh_access_token(db: Session, account: EmailAccount) -> str:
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


def _parse_sender(raw_from: str) -> tuple[str, str]:
    """Extract (sender_name, sender_email) from an RFC-2822 From header."""
    match = re.match(r'^\s*"?([^"<]+?)"?\s*<([^>]+)>\s*$', raw_from or "")
    if match:
        return match.group(1).strip(), match.group(2).strip()
    cleaned = (raw_from or "").strip("<> ").strip()
    return cleaned or "Unknown Sender", cleaned or "unknown@example.com"


def _extract_gmail_body_and_attachments(payload: dict) -> tuple[str, list[dict[str, Any]]]:
    """Walk a Gmail MIME payload tree for plain text body and attachment metadata."""
    text_parts: list[str] = []
    attachments: list[dict[str, Any]] = []

    def _walk(part: dict) -> None:
        filename = part.get("filename") or ""
        mime_type = part.get("mimeType", "application/octet-stream")
        body = part.get("body", {})
        if filename:
            attachments.append(
                {
                    "filename": filename,
                    "content_type": mime_type,
                    "size_bytes": int(body.get("size", 0)),
                    "analysis_status": "not_analyzed",
                    "summary": None,
                }
            )
        elif mime_type == "text/plain" and body.get("data"):
            raw = body["data"]
            padded = raw + "=" * (-len(raw) % 4)
            text_parts.append(base64.urlsafe_b64decode(padded).decode("utf-8", errors="replace"))

        for sub in part.get("parts", []) or []:
            _walk(sub)

    _walk(payload)
    return "\n".join(p.strip() for p in text_parts if p.strip()), attachments


def sync_account_messages(
    db: Session, account: EmailAccount, limit: int = 15
) -> int:
    """Sync recent messages from a connected Gmail or Outlook account into PostgreSQL."""
    if account.is_demo:
        return 0
    if not account.access_token_enc:
        raise RuntimeError("Account is missing OAuth credentials.")

    access_token = decrypt_token(account.access_token_enc)
    user_tag = hashlib.sha1(account.user_id.encode("utf-8")).hexdigest()[:8]
    synced = 0

    with httpx.Client(timeout=20.0) as http:
        if account.provider == "gmail":
            headers = {"Authorization": f"Bearer {access_token}"}
            list_res = http.get(
                "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                params={"maxResults": limit},
                headers=headers,
            )
            if list_res.status_code == 401 and account.refresh_token_enc:
                access_token = _refresh_access_token(db, account)
                headers = {"Authorization": f"Bearer {access_token}"}
                list_res = http.get(
                    "https://gmail.googleapis.com/gmail/v1/users/me/messages",
                    params={"maxResults": limit},
                    headers=headers,
                )
            list_res.raise_for_status()
            msg_refs = list_res.json().get("messages", [])

            for ref in msg_refs:
                msg_id = f"gmail_{user_tag}_{ref['id']}"
                if db.query(Message).filter(Message.id == msg_id).first():
                    continue
                detail_res = http.get(
                    f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{ref['id']}",
                    params={"format": "full"},
                    headers=headers,
                )
                detail_res.raise_for_status()
                data = detail_res.json()
                hdrs = {
                    h["name"].lower(): h["value"]
                    for h in data.get("payload", {}).get("headers", [])
                }
                subject = hdrs.get("subject") or "(No Subject)"
                sender_name, sender_email = _parse_sender(hdrs.get("from", ""))
                recipient = hdrs.get("to") or account.email_address
                try:
                    received_at = parsedate_to_datetime(hdrs["date"]).astimezone(timezone.utc)
                except Exception:
                    received_at = datetime.now(timezone.utc)

                body_text, attachments = _extract_gmail_body_and_attachments(
                    data.get("payload", {})
                )
                if not body_text:
                    body_text = data.get("snippet", "")

                thread_id = f"gmail_thr_{user_tag}_{data.get('threadId', ref['id'])}"
                thread = db.query(Thread).filter(Thread.id == thread_id).first()
                if not thread:
                    thread = Thread(
                        id=thread_id,
                        user_id=account.user_id,
                        subject=subject,
                        updated_at=received_at,
                    )
                    db.add(thread)
                    db.flush()
                elif received_at > thread.updated_at:
                    thread.updated_at = received_at

                label_ids = set(data.get("labelIds", []))
                db.add(
                    Message(
                        id=msg_id,
                        user_id=account.user_id,
                        account_id=account.id,
                        thread_id=thread.id,
                        sender_name=sender_name,
                        sender_email=sender_email,
                        recipient_email=recipient,
                        body_text=body_text,
                        received_at=received_at,
                        is_read="UNREAD" not in label_ids,
                        is_archived="INBOX" not in label_ids,
                        is_deleted="TRASH" in label_ids,
                        attachments=attachments,
                    )
                )
                synced += 1

        elif account.provider == "outlook":
            headers = {"Authorization": f"Bearer {access_token}"}
            list_res = http.get(
                "https://graph.microsoft.com/v1.0/me/messages",
                params={"$top": limit, "$orderby": "receivedDateTime desc"},
                headers=headers,
            )
            if list_res.status_code == 401 and account.refresh_token_enc:
                access_token = _refresh_access_token(db, account)
                headers = {"Authorization": f"Bearer {access_token}"}
                list_res = http.get(
                    "https://graph.microsoft.com/v1.0/me/messages",
                    params={"$top": limit, "$orderby": "receivedDateTime desc"},
                    headers=headers,
                )
            list_res.raise_for_status()

            for item in list_res.json().get("value", []):
                msg_id = f"outlook_{user_tag}_{item['id'][:52]}"
                if db.query(Message).filter(Message.id == msg_id).first():
                    continue
                sender_info = item.get("from", {}).get("emailAddress", {})
                sender_name = sender_info.get("name") or sender_info.get("address") or "Unknown"
                sender_email = sender_info.get("address") or "unknown@example.com"
                subject = item.get("subject") or "(No Subject)"
                received_str = item.get("receivedDateTime")
                try:
                    received_at = datetime.fromisoformat(
                        received_str.replace("Z", "+00:00")
                    ).astimezone(timezone.utc)
                except Exception:
                    received_at = datetime.now(timezone.utc)

                thread_id = f"outlook_thr_{user_tag}_{(item.get('conversationId') or item['id'])[:50]}"
                thread = db.query(Thread).filter(Thread.id == thread_id).first()
                if not thread:
                    thread = Thread(
                        id=thread_id,
                        user_id=account.user_id,
                        subject=subject,
                        updated_at=received_at,
                    )
                    db.add(thread)
                    db.flush()
                elif received_at > thread.updated_at:
                    thread.updated_at = received_at

                body_text = item.get("bodyPreview") or item.get("body", {}).get("content", "")
                db.add(
                    Message(
                        id=msg_id,
                        user_id=account.user_id,
                        account_id=account.id,
                        thread_id=thread.id,
                        sender_name=sender_name,
                        sender_email=sender_email,
                        recipient_email=account.email_address,
                        body_text=body_text,
                        received_at=received_at,
                        is_read=bool(item.get("isRead", False)),
                        is_archived=False,
                        is_deleted=False,
                        attachments=[],
                    )
                )
                synced += 1

    db.commit()
    return synced


def send_via_provider(
    db: Session,
    account: EmailAccount,
    recipient_email: str,
    subject: str,
    body_text: str,
) -> None:
    """Send an email through the connected live Gmail or Outlook provider."""
    if account.is_demo:
        return
    if not account.access_token_enc:
        raise RuntimeError("Live account is missing OAuth credentials.")

    access_token = decrypt_token(account.access_token_enc)

    with httpx.Client(timeout=15.0) as http:
        if account.provider == "gmail":
            mime_msg = EmailMessage()
            mime_msg["To"] = recipient_email
            mime_msg["From"] = account.email_address
            mime_msg["Subject"] = subject
            mime_msg.set_content(body_text)
            raw_b64 = base64.urlsafe_b64encode(mime_msg.as_bytes()).decode("ascii")

            headers = {"Authorization": f"Bearer {access_token}"}
            res = http.post(
                "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                json={"raw": raw_b64},
                headers=headers,
            )
            if res.status_code == 401 and account.refresh_token_enc:
                access_token = _refresh_access_token(db, account)
                headers = {"Authorization": f"Bearer {access_token}"}
                res = http.post(
                    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                    json={"raw": raw_b64},
                    headers=headers,
                )
            res.raise_for_status()

        elif account.provider == "outlook":
            headers = {"Authorization": f"Bearer {access_token}"}
            payload = {
                "message": {
                    "subject": subject,
                    "body": {"contentType": "Text", "content": body_text},
                    "toRecipients": [{"emailAddress": {"address": recipient_email}}],
                },
                "saveToSentItems": "true",
            }
            res = http.post(
                "https://graph.microsoft.com/v1.0/me/sendMail",
                json=payload,
                headers=headers,
            )
            if res.status_code == 401 and account.refresh_token_enc:
                access_token = _refresh_access_token(db, account)
                headers = {"Authorization": f"Bearer {access_token}"}
                res = http.post(
                    "https://graph.microsoft.com/v1.0/me/sendMail",
                    json=payload,
                    headers=headers,
                )
            res.raise_for_status()
