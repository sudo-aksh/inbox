"""Gmail provider plugin implementing two-way mailbox sync, status push, send, and attachments."""

import base64
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import parsedate_to_datetime
import hashlib
import logging
from typing import Any, Optional

import httpx
from sqlalchemy.orm import Session

from app.models import EmailAccount, FollowUpReminder, Message, ResourceItem, Thread
from app.services.providers.common import (
    clean_str,
    html_to_text_and_links,
    http_request_with_refresh,
    parse_sender,
    upsert_thread,
)
from app.services.group_service import resolve_group_id_for_message
from app.services.resource_service import extract_resources_for_messages

logger = logging.getLogger("uvicorn.error")


def extract_gmail_message_id(local_msg_id: str, user_id: str) -> Optional[str]:
    """Extract raw Gmail API message ID from local Message.id if it came from Gmail."""
    user_tag = hashlib.sha1(user_id.encode("utf-8")).hexdigest()[:8]
    prefix = f"gmail_{user_tag}_"
    if local_msg_id.startswith(prefix):
        raw_id = local_msg_id[len(prefix) :]
        return raw_id or None
    return None


def extract_gmail_thread_id(local_thread_id: str, user_id: str) -> Optional[str]:
    """Extract raw Gmail API threadId from local Thread.id if available."""
    user_tag = hashlib.sha1(user_id.encode("utf-8")).hexdigest()[:8]
    prefix = f"gmail_thr_{user_tag}_"
    if local_thread_id.startswith(prefix):
        raw_id = local_thread_id[len(prefix) :]
        return raw_id or None
    return None


def _extract_gmail_body_and_attachments(
    payload: dict,
) -> tuple[str, list[dict[str, Any]]]:
    """Walk a Gmail MIME payload tree for body text (plain or HTML) and attachment metadata."""
    text_parts: list[str] = []
    html_parts: list[str] = []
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
                    "attachment_id": body.get("attachmentId"),
                    "analysis_status": "not_analyzed",
                    "summary": None,
                }
            )
        elif mime_type == "text/plain" and body.get("data"):
            raw = body["data"]
            padded = raw + "=" * (-len(raw) % 4)
            text_parts.append(
                base64.urlsafe_b64decode(padded).decode("utf-8", errors="replace")
            )
        elif mime_type == "text/html" and body.get("data"):
            raw = body["data"]
            padded = raw + "=" * (-len(raw) % 4)
            html_parts.append(
                base64.urlsafe_b64decode(padded).decode("utf-8", errors="replace")
            )

        for sub in part.get("parts", []) or []:
            _walk(sub)

    _walk(payload)
    plain_text = "\n".join(p.strip() for p in text_parts if p.strip())
    if plain_text:
        return plain_text, attachments
    if html_parts:
        converted, links = html_to_text_and_links("\n".join(html_parts))
        if links:
            unique_links = list(dict.fromkeys(links))[:10]
            missing_links = [u for u in unique_links if u not in converted]
            if missing_links:
                converted = (
                    converted + "\n\nLinks:\n" + "\n".join(missing_links)
                ).strip()
        return converted, attachments
    return "", attachments


def _find_gmail_attachment_part(
    payload: dict, target_filename: str, target_index: Optional[int] = None
) -> Optional[dict]:
    """Walk Gmail MIME tree and return matching attachment part."""
    found: list[dict] = []

    def _walk(part: dict) -> None:
        if part.get("filename"):
            found.append(part)
        for sub in part.get("parts", []) or []:
            _walk(sub)

    _walk(payload)
    if target_index is not None and 0 <= target_index < len(found):
        return found[target_index]
    for part in found:
        if (part.get("filename") or "").strip() == target_filename.strip():
            return part
    return found[0] if len(found) == 1 else None


def _list_gmail_message_refs(
    http: httpx.Client,
    db: Session,
    account: EmailAccount,
    headers: dict[str, str],
    *,
    label_ids: Optional[list[str]] = None,
    include_spam_trash: bool = False,
    max_pages: int = 100,
) -> tuple[list[dict[str, Any]], set[str], dict[str, str], bool]:
    """Paginate lightweight Gmail message IDs for a label/query filter."""
    refs: list[dict[str, Any]] = []
    id_set: set[str] = set()
    page_token: Optional[str] = None
    completed = False

    for _ in range(max_pages):
        params: dict[str, Any] = {
            "maxResults": 500,
            "includeSpamTrash": "true" if include_spam_trash else "false",
        }
        if label_ids:
            params["labelIds"] = label_ids
        if page_token:
            params["pageToken"] = page_token

        res, headers = http_request_with_refresh(
            http,
            db,
            account,
            "GET",
            "https://gmail.googleapis.com/gmail/v1/users/me/messages",
            headers,
            params=params,
        )
        res.raise_for_status()
        data = res.json()
        page_refs = data.get("messages", [])
        for ref in page_refs:
            rid = ref.get("id")
            if rid and rid not in id_set:
                id_set.add(rid)
                refs.append(ref)

        page_token = data.get("nextPageToken")
        if not page_token:
            completed = True
            break

    return refs, id_set, headers, completed


def _resolve_category_from_sets(
    gid: str,
    *,
    personal_ids: set[str],
    promotions_ids: set[str],
    social_ids: set[str],
    updates_ids: set[str],
    forums_ids: set[str],
) -> Optional[str]:
    if gid in personal_ids:
        return "personal"
    if gid in promotions_ids:
        return "promotions"
    if gid in updates_ids:
        return "updates"
    if gid in social_ids:
        return "social"
    if gid in forums_ids:
        return "forums"
    return None


def _resolve_category_from_labels(label_ids: set[str]) -> Optional[str]:
    if "CATEGORY_PERSONAL" in label_ids:
        return "personal"
    if "CATEGORY_PROMOTIONS" in label_ids:
        return "promotions"
    if "CATEGORY_UPDATES" in label_ids:
        return "updates"
    if "CATEGORY_SOCIAL" in label_ids:
        return "social"
    if "CATEGORY_FORUMS" in label_ids:
        return "forums"
    return None


class GmailPlugin:
    """Gmail API plugin for Inbox Lens."""

    provider_name = "gmail"

    def sync_messages(
        self,
        db: Session,
        account: EmailAccount,
        *,
        user_tag: str,
        access_token: str,
        limit: Optional[int] = None,
    ) -> int:
        """Reconcile all non-deleted Gmail emails, labels, spam, trash, and fetch new items."""
        return self.sync_messages_with_stats(
            db,
            account,
            user_tag=user_tag,
            access_token=access_token,
            limit=limit,
        )["synced_messages"]

    def sync_messages_with_stats(
        self,
        db: Session,
        account: EmailAccount,
        *,
        user_tag: str,
        access_token: str,
        limit: Optional[int] = None,
    ) -> dict[str, int]:
        """Reconcile Gmail mailbox and return sync/reconciliation counts."""
        headers = {"Authorization": f"Bearer {access_token}"}
        synced = 0
        deleted_count = 0
        active_inbox_count = 0
        inbox_total = 0
        trash_total = 0

        with httpx.Client(timeout=30.0) as http:
            non_spam_refs, all_non_spam_ids, headers, full_main = (
                _list_gmail_message_refs(http, db, account, headers)
            )
            draft_refs, draft_ids, headers, full_drafts = _list_gmail_message_refs(
                http, db, account, headers, label_ids=["DRAFT"]
            )
            spam_refs, spam_ids, headers, full_spam = _list_gmail_message_refs(
                http,
                db,
                account,
                headers,
                label_ids=["SPAM"],
                include_spam_trash=True,
            )
            _, inbox_ids, headers, full_inbox = _list_gmail_message_refs(
                http, db, account, headers, label_ids=["INBOX"]
            )
            _, unread_ids, headers, full_unread = _list_gmail_message_refs(
                http, db, account, headers, label_ids=["UNREAD"]
            )
            _, starred_ids, headers, full_starred = _list_gmail_message_refs(
                http,
                db,
                account,
                headers,
                label_ids=["STARRED"],
                include_spam_trash=True,
            )
            _, sent_ids, headers, full_sent = _list_gmail_message_refs(
                http, db, account, headers, label_ids=["SENT"]
            )
            trash_refs, trash_ids, headers, full_trash = _list_gmail_message_refs(
                http,
                db,
                account,
                headers,
                label_ids=["TRASH"],
                include_spam_trash=True,
            )
            _, cat_personal_ids, headers, full_personal = _list_gmail_message_refs(
                http, db, account, headers, label_ids=["CATEGORY_PERSONAL"]
            )
            _, cat_promotions_ids, headers, full_promo = _list_gmail_message_refs(
                http, db, account, headers, label_ids=["CATEGORY_PROMOTIONS"]
            )
            _, cat_social_ids, headers, full_social = _list_gmail_message_refs(
                http, db, account, headers, label_ids=["CATEGORY_SOCIAL"]
            )
            _, cat_updates_ids, headers, full_updates = _list_gmail_message_refs(
                http, db, account, headers, label_ids=["CATEGORY_UPDATES"]
            )
            _, cat_forums_ids, headers, full_forums = _list_gmail_message_refs(
                http, db, account, headers, label_ids=["CATEGORY_FORUMS"]
            )

            all_gmail_ids = all_non_spam_ids | spam_ids | trash_ids | draft_ids
            completed_full_reconcile = (
                full_main and full_drafts and full_spam and full_trash
            )
            full_categories = (
                full_personal and full_promo and full_social and full_updates and full_forums
            )

            local_msgs = (
                db.query(Message)
                .filter(Message.account_id == account.id)
                .all()
            )
            existing_raw_ids: set[str] = set()
            changed = False
            ids_to_hard_delete: list[str] = []
            affected_thread_ids: set[str] = set()

            for msg in local_msgs:
                gid = extract_gmail_message_id(msg.id, account.user_id)
                if gid is None or (completed_full_reconcile and gid not in all_gmail_ids):
                    ids_to_hard_delete.append(msg.id)
                    affected_thread_ids.add(msg.thread_id)
                    changed = True
                    continue

                existing_raw_ids.add(gid)
                next_deleted = gid in trash_ids
                if msg.is_deleted != next_deleted:
                    msg.is_deleted = next_deleted
                    changed = True

                next_draft = (gid in draft_ids) and (not next_deleted)
                if msg.is_draft != next_draft:
                    msg.is_draft = next_draft
                    changed = True

                if full_spam:
                    next_spam = (gid in spam_ids) and (not next_deleted)
                    if msg.is_spam != next_spam:
                        msg.is_spam = next_spam
                        changed = True

                if full_starred:
                    next_starred = gid in starred_ids
                    if msg.is_starred != next_starred:
                        msg.is_starred = next_starred
                        changed = True

                if full_sent:
                    next_sent = gid in sent_ids
                    if msg.is_sent != next_sent:
                        msg.is_sent = next_sent
                        changed = True

                if full_categories:
                    next_cat = _resolve_category_from_sets(
                        gid,
                        personal_ids=cat_personal_ids,
                        promotions_ids=cat_promotions_ids,
                        social_ids=cat_social_ids,
                        updates_ids=cat_updates_ids,
                        forums_ids=cat_forums_ids,
                    )
                    if msg.gmail_category != next_cat:
                        msg.gmail_category = next_cat
                        changed = True

                if not msg.is_deleted and not msg.is_draft and not msg.is_spam:
                    if full_inbox:
                        next_archived = gid not in inbox_ids
                        if msg.is_archived != next_archived:
                            msg.is_archived = next_archived
                            changed = True
                elif msg.is_deleted or msg.is_draft:
                    if msg.is_archived:
                        msg.is_archived = False
                        changed = True

                if full_unread:
                    next_read = gid not in unread_ids
                    if msg.is_read != next_read:
                        msg.is_read = next_read
                        changed = True

            if ids_to_hard_delete:
                for i in range(0, len(ids_to_hard_delete), 500):
                    chunk = ids_to_hard_delete[i : i + 500]
                    db.query(FollowUpReminder).filter(
                        FollowUpReminder.user_id == account.user_id,
                        FollowUpReminder.message_id.in_(chunk),
                    ).update({"message_id": None}, synchronize_session=False)
                    db.query(ResourceItem).filter(
                        ResourceItem.user_id == account.user_id,
                        ResourceItem.id.like("res_auto_%"),
                        ResourceItem.message_id.in_(chunk),
                    ).delete(synchronize_session=False)
                    db.query(ResourceItem).filter(
                        ResourceItem.user_id == account.user_id,
                        ResourceItem.message_id.in_(chunk),
                    ).update({"message_id": None}, synchronize_session=False)
                    db.query(Message).filter(
                        Message.account_id == account.id,
                        Message.id.in_(chunk),
                    ).delete(synchronize_session=False)
                db.flush()

                for tid in affected_thread_ids:
                    remaining_msgs = (
                        db.query(Message.id)
                        .filter(Message.thread_id == tid)
                        .first()
                    )
                    if remaining_msgs is None:
                        thread_obj = (
                            db.query(Thread)
                            .filter(Thread.id == tid, Thread.user_id == account.user_id)
                            .first()
                        )
                        if thread_obj and not thread_obj.drafts:
                            db.delete(thread_obj)

            if changed:
                db.commit()

            remaining_local = (
                db.query(Message)
                .filter(Message.account_id == account.id)
                .all()
            )
            deleted_count = len(ids_to_hard_delete)
            inbox_total = len(cat_personal_ids) if full_categories else len(inbox_ids)
            trash_total = len(trash_ids)
            active_inbox_count = sum(
                1
                for m in remaining_local
                if not m.is_deleted
                and not m.is_draft
                and not m.is_archived
                and not m.is_spam
                and (m.gmail_category is None or m.gmail_category == "personal")
            )
            logger.info(
                "Gmail sync reconcile account=%s gmail_all=%d gmail_primary_inbox=%d gmail_all_inbox=%d gmail_trash=%d hard_deleted=%d local_remaining=%d local_active_inbox=%d",
                account.id,
                len(all_gmail_ids),
                len(cat_personal_ids),
                len(inbox_ids),
                len(trash_ids),
                deleted_count,
                len(remaining_local),
                active_inbox_count,
            )

            # Build ordered list of newly arrived / missing Gmail messages (including Bin, Drafts, Spam)
            new_refs: list[dict[str, Any]] = []
            seen_new: set[str] = set()
            for ref in non_spam_refs + spam_refs + draft_refs + trash_refs:
                gid = ref.get("id")
                if not gid or gid in existing_raw_ids or gid in seen_new:
                    continue
                seen_new.add(gid)
                new_refs.append(ref)

            if limit is not None and limit > 0:
                new_refs = new_refs[:limit]

            batch_messages: list[Message] = []
            for ref in new_refs:
                gid = ref["id"]
                detail_res, headers = http_request_with_refresh(
                    http,
                    db,
                    account,
                    "GET",
                    f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{gid}",
                    headers,
                    params={"format": "full"},
                )
                if detail_res.status_code == 404:
                    continue
                detail_res.raise_for_status()
                data = detail_res.json()
                label_ids = set(data.get("labelIds", []))

                hdrs = {
                    h["name"].lower(): h["value"]
                    for h in data.get("payload", {}).get("headers", [])
                }
                subject = clean_str(hdrs.get("subject"), 500) or "(No Subject)"
                sender_name, sender_email = parse_sender(hdrs.get("from", ""))
                sender_name = clean_str(sender_name, 255) or "Unknown Sender"
                sender_email = clean_str(sender_email, 255) or "unknown@example.com"
                recipient = (
                    clean_str(hdrs.get("to") or account.email_address, 255)
                    or account.email_address
                )
                try:
                    received_at = parsedate_to_datetime(hdrs["date"]).astimezone(
                        timezone.utc
                    )
                except Exception:
                    received_at = datetime.now(timezone.utc)

                body_text, attachments = _extract_gmail_body_and_attachments(
                    data.get("payload", {})
                )
                if not body_text:
                    body_text = data.get("snippet", "")
                body_text = clean_str(body_text)
                for att in attachments:
                    att["filename"] = clean_str(att.get("filename"), 255)
                    att["content_type"] = clean_str(att.get("content_type"), 128)

                thread_id = f"gmail_thr_{user_tag}_{data.get('threadId', gid)}"
                if len(thread_id) > 100:
                    thread_id = (
                        f"gmail_thr_{hashlib.sha1(thread_id.encode('utf-8')).hexdigest()[:24]}"
                    )
                thread = upsert_thread(
                    db, thread_id, account.user_id, subject, received_at
                )

                is_deleted = ("TRASH" in label_ids) or (gid in trash_ids)
                is_draft = (("DRAFT" in label_ids) or (gid in draft_ids)) and (not is_deleted)
                is_spam = (("SPAM" in label_ids) or (gid in spam_ids)) and (not is_deleted)
                is_starred = ("STARRED" in label_ids) or (gid in starred_ids)
                is_sent = ("SENT" in label_ids) or (gid in sent_ids)
                is_archived = (
                    ("INBOX" not in label_ids)
                    and (not is_spam)
                    and (not is_deleted)
                    and (not is_draft)
                )
                gmail_category = _resolve_category_from_labels(label_ids) or (
                    _resolve_category_from_sets(
                        gid,
                        personal_ids=cat_personal_ids,
                        promotions_ids=cat_promotions_ids,
                        social_ids=cat_social_ids,
                        updates_ids=cat_updates_ids,
                        forums_ids=cat_forums_ids,
                    )
                    if full_categories
                    else None
                )
                msg_id = f"gmail_{user_tag}_{gid}"
                cc_header = hdrs.get("cc") or ""
                delivered_header = hdrs.get("delivered-to") or ""
                group_recipients = ", ".join(
                    val for val in (recipient, cc_header, delivered_header) if val
                )
                matched_group_id = resolve_group_id_for_message(
                    db,
                    user_id=account.user_id,
                    sender_email=sender_email,
                    recipient_email=group_recipients,
                    subject=subject,
                    thread_id=thread.id,
                )

                msg_obj = Message(
                    id=msg_id,
                    user_id=account.user_id,
                    account_id=account.id,
                    thread_id=thread.id,
                    group_id=matched_group_id,
                    sender_name=sender_name,
                    sender_email=sender_email,
                    recipient_email=recipient,
                    body_text=body_text,
                    received_at=received_at,
                    is_read="UNREAD" not in label_ids,
                    is_archived=is_archived,
                    is_deleted=is_deleted,
                    is_spam=is_spam,
                    is_starred=is_starred,
                    is_sent=is_sent,
                    is_draft=is_draft,
                    gmail_category=gmail_category,
                    attachments=attachments,
                )
                db.add(msg_obj)
                batch_messages.append(msg_obj)
                synced += 1

                if len(batch_messages) >= 50:
                    db.flush()
                    extract_resources_for_messages(
                        db, account.user_id, batch_messages, commit=False
                    )
                    db.commit()
                    batch_messages.clear()

            if batch_messages:
                db.flush()
                extract_resources_for_messages(
                    db, account.user_id, batch_messages, commit=False
                )
                db.commit()

            final_active_inbox = (
                db.query(Message)
                .filter(
                    Message.account_id == account.id,
                    Message.is_deleted.is_(False),
                    Message.is_draft.is_(False),
                    Message.is_archived.is_(False),
                    Message.is_spam.is_(False),
                    (Message.gmail_category.is_(None) | (Message.gmail_category == "personal")),
                )
                .count()
            )

        return {
            "synced_messages": synced,
            "removed_messages": deleted_count,
            "provider_inbox_count": inbox_total,
            "provider_trash_count": trash_total,
            "local_active_inbox": final_active_inbox,
        }

    def sync_message_status(
        self,
        db: Session,
        account: EmailAccount,
        msg: Message,
        *,
        access_token: str,
        is_read: Optional[bool] = None,
        is_archived: Optional[bool] = None,
        is_deleted: Optional[bool] = None,
        is_spam: Optional[bool] = None,
        is_starred: Optional[bool] = None,
    ) -> tuple[bool, Optional[str]]:
        """Push read/archive/trash/spam/star changes back to Gmail."""
        gmail_id = extract_gmail_message_id(msg.id, account.user_id)
        if not gmail_id:
            return False, None

        headers = {"Authorization": f"Bearer {access_token}"}
        with httpx.Client(timeout=15.0) as http:
            if is_deleted is True:
                res, headers = http_request_with_refresh(
                    http,
                    db,
                    account,
                    "POST",
                    f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{gmail_id}/trash",
                    headers,
                )
                if res.status_code == 403:
                    return (
                        False,
                        "Reconnect Gmail in Accounts to grant modify permission for two-way trash sync.",
                    )
                if res.status_code not in (200, 404):
                    res.raise_for_status()
            elif is_deleted is False:
                res, headers = http_request_with_refresh(
                    http,
                    db,
                    account,
                    "POST",
                    f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{gmail_id}/untrash",
                    headers,
                )
                if res.status_code == 403:
                    return (
                        False,
                        "Reconnect Gmail in Accounts to grant modify permission for two-way restore sync.",
                    )
                if res.status_code not in (200, 404):
                    res.raise_for_status()

            add_labels: list[str] = []
            remove_labels: list[str] = []
            if is_read is True:
                remove_labels.append("UNREAD")
            elif is_read is False:
                add_labels.append("UNREAD")

            if is_archived is True:
                remove_labels.append("INBOX")
            elif is_archived is False:
                add_labels.append("INBOX")

            if is_spam is True:
                add_labels.append("SPAM")
                if "INBOX" not in remove_labels:
                    remove_labels.append("INBOX")
            elif is_spam is False:
                remove_labels.append("SPAM")

            if is_starred is True:
                add_labels.append("STARRED")
            elif is_starred is False:
                remove_labels.append("STARRED")

            if add_labels or remove_labels:
                res, headers = http_request_with_refresh(
                    http,
                    db,
                    account,
                    "POST",
                    f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{gmail_id}/modify",
                    headers,
                    json_body={
                        "addLabelIds": add_labels,
                        "removeLabelIds": remove_labels,
                    },
                )
                if res.status_code == 403:
                    return (
                        False,
                        "Reconnect Gmail in Accounts to grant modify permission for two-way label sync.",
                    )
                if res.status_code not in (200, 404):
                    res.raise_for_status()

        return True, None

    def send_message(
        self,
        db: Session,
        account: EmailAccount,
        *,
        access_token: str,
        recipient_email: str,
        subject: str,
        body_text: str,
        gmail_thread_id: Optional[str] = None,
    ) -> Optional[str]:
        """Send an email via Gmail API and return the resulting Gmail message ID."""
        mime_msg = EmailMessage()
        mime_msg["To"] = recipient_email
        mime_msg["From"] = account.email_address
        mime_msg["Subject"] = subject
        mime_msg.set_content(body_text)
        raw_b64 = base64.urlsafe_b64encode(mime_msg.as_bytes()).decode("ascii")

        body_payload: dict[str, Any] = {"raw": raw_b64}
        if gmail_thread_id:
            body_payload["threadId"] = gmail_thread_id

        headers = {"Authorization": f"Bearer {access_token}"}
        with httpx.Client(timeout=15.0) as http:
            res, headers = http_request_with_refresh(
                http,
                db,
                account,
                "POST",
                "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                headers,
                json_body=body_payload,
            )
            res.raise_for_status()
            return res.json().get("id")

    def download_attachment(
        self,
        db: Session,
        account: EmailAccount,
        msg: Message,
        *,
        access_token: str,
        filename: str,
        content_type: str = "application/octet-stream",
        attachment_id: Optional[str] = None,
        attachment_index: Optional[int] = None,
    ) -> tuple[bytes, str, str]:
        """Download attachment bytes from Gmail API for a synced message."""
        gmail_id = extract_gmail_message_id(msg.id, account.user_id)
        if not gmail_id:
            raise RuntimeError("This message was not synced from Gmail.")

        headers = {"Authorization": f"Bearer {access_token}"}
        with httpx.Client(timeout=30.0) as http:
            inline_data: Optional[str] = None
            if not attachment_id:
                detail_res, headers = http_request_with_refresh(
                    http,
                    db,
                    account,
                    "GET",
                    f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{gmail_id}",
                    headers,
                    params={"format": "full"},
                )
                detail_res.raise_for_status()
                part = _find_gmail_attachment_part(
                    detail_res.json().get("payload", {}),
                    target_filename=filename,
                    target_index=attachment_index,
                )
                if not part:
                    raise RuntimeError("Attachment not found on Gmail message.")
                body = part.get("body", {})
                attachment_id = body.get("attachmentId")
                inline_data = body.get("data")
                filename = part.get("filename") or filename
                content_type = part.get("mimeType") or content_type

            if inline_data:
                raw_str = inline_data
            elif attachment_id:
                att_res, headers = http_request_with_refresh(
                    http,
                    db,
                    account,
                    "GET",
                    f"https://gmail.googleapis.com/gmail/v1/users/me/messages/{gmail_id}/attachments/{attachment_id}",
                    headers,
                )
                att_res.raise_for_status()
                raw_str = att_res.json().get("data") or ""
            else:
                raise RuntimeError("Attachment payload is empty.")

        padded = raw_str + "=" * (-len(raw_str) % 4)
        return base64.urlsafe_b64decode(padded), filename, content_type
