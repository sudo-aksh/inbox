"""Extract PDFs, documents, and links from synced email messages into Resource Hub."""

import hashlib
import re
from typing import Iterable, Optional
from urllib.parse import urlparse

from sqlalchemy.orm import Session

from app.models import Message, ResourceItem

_URL_RE = re.compile(r"https?://[^\s<>\"'\]\)]+", re.IGNORECASE)
_NOISE_HOSTS = {
    "www.w3.org",
    "w3.org",
    "schema.org",
    "xmlns.com",
    "fonts.googleapis.com",
    "fonts.gstatic.com",
}
_ASSET_EXTENSIONS = (
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".svg",
    ".ico",
    ".css",
    ".js",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
)
_DOC_EXTENSIONS = (
    ".doc",
    ".docx",
    ".xls",
    ".xlsx",
    ".ppt",
    ".pptx",
    ".csv",
    ".txt",
    ".rtf",
    ".odt",
    ".ods",
    ".odp",
    ".md",
    ".zip",
)


def _clean_text(value: Optional[str], max_len: int) -> str:
    cleaned = (value or "").replace("\x00", "").strip()
    return cleaned[:max_len] if len(cleaned) > max_len else cleaned


def _format_size(size_bytes: int) -> str:
    if size_bytes <= 0:
        return "Attachment"
    if size_bytes < 1024:
        return f"{size_bytes} B"
    if size_bytes < 1024 * 1024:
        return f"{max(1, round(size_bytes / 1024))} KB"
    return f"{size_bytes / (1024 * 1024):.1f} MB"


def _classify_attachment(filename: str, content_type: str, size_bytes: int) -> Optional[str]:
    lower_name = filename.lower()
    lower_ct = content_type.lower()
    if lower_name.endswith(".pdf") or "pdf" in lower_ct:
        return "PDF"
    if lower_ct.startswith("image/") and size_bytes < 25_000:
        return None
    if lower_name.endswith(_DOC_EXTENSIONS) or any(
        k in lower_ct for k in ("document", "spreadsheet", "presentation", "msword", "officedocument", "text/plain", "text/csv", "zip")
    ):
        return "Document"
    if not lower_ct.startswith("image/"):
        return "Document"
    return None


def _extract_links_from_text(text: str, max_links: int = 5) -> list[tuple[str, str, str]]:
    """Return up to max_links tuples of (url, title, host) from message body text."""
    seen: set[str] = set()
    results: list[tuple[str, str, str]] = []
    for raw_match in _URL_RE.findall(text or ""):
        url = raw_match.rstrip(".,;:!?)\"'")
        if len(url) > 1000 or url in seen:
            continue
        lower_url = url.lower()
        if "unsubscribe" in lower_url or "optout" in lower_url or "manage-preferences" in lower_url:
            continue
        try:
            parsed = urlparse(url)
        except Exception:
            continue
        host = (parsed.netloc or "").lower()
        if not host or host in _NOISE_HOSTS:
            continue
        path_lower = (parsed.path or "").lower()
        if path_lower.endswith(_ASSET_EXTENSIONS):
            continue

        seen.add(url)
        path_part = parsed.path.strip("/")
        display_title = f"{host}/{path_part}" if path_part else host
        results.append((url, _clean_text(display_title, 120), _clean_text(host, 200)))
        if len(results) >= max_links:
            break
    return results


def _deterministic_resource_id(user_id: str, msg_id: str, kind: str, key: str) -> str:
    digest = hashlib.sha1(f"{user_id}:{msg_id}:{kind}:{key}".encode("utf-8")).hexdigest()[:16]
    return f"res_auto_{digest}"


def extract_resources_for_messages(
    db: Session,
    user_id: str,
    messages: Iterable[Message],
    commit: bool = True,
) -> int:
    """Extract attachments and useful links from messages into ResourceItem rows."""
    msg_list = [m for m in messages if not m.is_deleted and not m.is_draft and not m.is_spam]
    if not msg_list:
        return 0

    msg_ids = [m.id for m in msg_list]
    existing_ids = {
        row[0]
        for row in db.query(ResourceItem.id)
        .filter(ResourceItem.user_id == user_id, ResourceItem.message_id.in_(msg_ids))
        .all()
    }

    created = 0
    for msg in msg_list:
        source_name = _clean_text(msg.sender_name or msg.sender_email, 200) or "Email"

        for att in msg.attachments or []:
            if not isinstance(att, dict):
                continue
            filename = _clean_text(att.get("filename"), 300)
            if not filename:
                continue
            content_type = _clean_text(att.get("content_type"), 128)
            try:
                size_bytes = int(att.get("size_bytes") or 0)
            except (TypeError, ValueError):
                size_bytes = 0

            res_type = _classify_attachment(filename, content_type, size_bytes)
            if not res_type:
                continue

            res_id = _deterministic_resource_id(user_id, msg.id, res_type, filename)
            if res_id in existing_ids:
                continue
            existing_ids.add(res_id)

            db.add(
                ResourceItem(
                    id=res_id,
                    user_id=user_id,
                    title=filename,
                    resource_type=res_type,
                    collection="Attachments",
                    source_name=source_name,
                    meta_text=_clean_text(_format_size(size_bytes), 200),
                    url=None,
                    is_important=False,
                    message_id=msg.id,
                    created_at=msg.received_at,
                )
            )
            created += 1

        for url, title, host in _extract_links_from_text(msg.body_text):
            res_id = _deterministic_resource_id(user_id, msg.id, "Link", url)
            if res_id in existing_ids:
                continue
            existing_ids.add(res_id)

            db.add(
                ResourceItem(
                    id=res_id,
                    user_id=user_id,
                    title=title,
                    resource_type="Link",
                    collection="Shared links",
                    source_name=source_name,
                    meta_text=host,
                    url=url,
                    is_important=False,
                    message_id=msg.id,
                    created_at=msg.received_at,
                )
            )
            created += 1

    if commit and created > 0:
        db.commit()
    return created
