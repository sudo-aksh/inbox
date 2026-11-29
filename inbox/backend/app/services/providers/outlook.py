"""Microsoft Graph / Outlook provider plugin for Inbox Lens."""

from datetime import datetime, timezone
from typing import Any, Optional

import httpx
from sqlalchemy.orm import Session

from app.models import EmailAccount, FollowUpReminder, Message, ResourceItem
from app.services.providers.common import (
    clean_str,
    html_to_text_and_links,
    http_request_with_refresh,
    upsert_thread,
)
from app.services.group_service import resolve_group_id_for_message
from app.services.resource_service import extract_resources_for_messages


class OutlookPlugin:
    """Microsoft Graph plugin for Inbox Lens."""

    provider_name = "outlook"

    def sync_messages(
        self,
        db: Session,
        account: EmailAccount,
        *,
        user_tag: str,
        access_token: str,
        limit: Optional[int] = None,
    ) -> int:
        """Paginate through Microsoft Graph messages and reconcile deletions on full scans."""
        synced = 0
        seen = 0
        page_size = 100 if limit is None else min(limit, 100)
        next_url: Optional[str] = "https://graph.microsoft.com/v1.0/me/messages"
        next_params: Optional[dict[str, Any]] = {
            "$top": page_size,
            "$orderby": "receivedDateTime desc",
        }
        headers = {"Authorization": f"Bearer {access_token}"}
        active_provider_ids: set[str] = set()
        completed_full_scan = False

        with httpx.Client(timeout=30.0) as http:
            excluded_folder_ids: set[str] = set()
            for folder_name in ("deleteditems", "drafts"):
                try:
                    f_res, headers = http_request_with_refresh(
                        http,
                        db,
                        account,
                        "GET",
                        f"https://graph.microsoft.com/v1.0/me/mailFolders/{folder_name}",
                        headers,
                        params={"$select": "id"},
                    )
                    if f_res.status_code == 200:
                        fid = f_res.json().get("id")
                        if fid:
                            excluded_folder_ids.add(fid)
                except Exception:
                    pass

            while next_url:
                list_res, headers = http_request_with_refresh(
                    http, db, account, "GET", next_url, headers, params=next_params
                )
                list_res.raise_for_status()
                list_data = list_res.json()
                items = list_data.get("value", [])
                if not items:
                    if limit is None:
                        completed_full_scan = True
                    break

                live_items = [
                    item
                    for item in items
                    if not item.get("isDraft")
                    and item.get("parentFolderId") not in excluded_folder_ids
                ]
                trashed_ids = {
                    f"outlook_{user_tag}_{item['id'][:52]}"
                    for item in items
                    if item.get("isDraft") or item.get("parentFolderId") in excluded_folder_ids
                }
                if trashed_ids:
                    trashed_list = list(trashed_ids)
                    db.query(FollowUpReminder).filter(
                        FollowUpReminder.user_id == account.user_id,
                        FollowUpReminder.message_id.in_(trashed_list),
                    ).update({"message_id": None}, synchronize_session=False)
                    db.query(ResourceItem).filter(
                        ResourceItem.user_id == account.user_id,
                        ResourceItem.id.like("res_auto_%"),
                        ResourceItem.message_id.in_(trashed_list),
                    ).delete(synchronize_session=False)
                    db.query(ResourceItem).filter(
                        ResourceItem.user_id == account.user_id,
                        ResourceItem.message_id.in_(trashed_list),
                    ).update({"message_id": None}, synchronize_session=False)
                    db.query(Message).filter(
                        Message.account_id == account.id,
                        Message.id.in_(trashed_list),
                    ).delete(synchronize_session=False)

                candidate_ids = [
                    f"outlook_{user_tag}_{item['id'][:52]}" for item in live_items
                ]
                if limit is None:
                    active_provider_ids.update(candidate_ids)

                existing_by_id = (
                    {
                        m.id: m
                        for m in db.query(Message)
                        .filter(Message.id.in_(candidate_ids))
                        .all()
                    }
                    if candidate_ids
                    else {}
                )
                page_messages: list[Message] = []

                for item, msg_id in zip(live_items, candidate_ids):
                    if limit is not None and seen >= limit:
                        break
                    seen += 1
                    existing_msg = existing_by_id.get(msg_id)
                    if existing_msg is not None:
                        existing_msg.is_read = bool(
                            item.get("isRead", existing_msg.is_read)
                        )
                        continue

                    sender_info = item.get("from", {}).get("emailAddress", {})
                    sender_name = (
                        clean_str(
                            sender_info.get("name") or sender_info.get("address"),
                            255,
                        )
                        or "Unknown"
                    )
                    sender_email = (
                        clean_str(sender_info.get("address"), 255)
                        or "unknown@example.com"
                    )
                    subject = (
                        clean_str(item.get("subject"), 500) or "(No Subject)"
                    )
                    received_str = item.get("receivedDateTime")
                    try:
                        received_at = datetime.fromisoformat(
                            received_str.replace("Z", "+00:00")
                        ).astimezone(timezone.utc)
                    except Exception:
                        received_at = datetime.now(timezone.utc)

                    thread_id = (
                        f"outlook_thr_{user_tag}_"
                        f"{(item.get('conversationId') or item['id'])[:50]}"
                    )
                    thread = upsert_thread(
                        db, thread_id, account.user_id, subject, received_at
                    )

                    raw_content = item.get("body", {}).get("content", "")
                    body_text = clean_str(
                        html_to_text_and_links(raw_content)[0]
                        if "<" in raw_content
                        else (item.get("bodyPreview") or raw_content)
                    )
                    recipient_addr = clean_str(account.email_address, 255)
                    matched_group_id = resolve_group_id_for_message(
                        db,
                        user_id=account.user_id,
                        sender_email=sender_email,
                        recipient_email=recipient_addr,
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
                        recipient_email=recipient_addr,
                        body_text=body_text,
                        received_at=received_at,
                        is_read=bool(item.get("isRead", False)),
                        is_archived=False,
                        is_deleted=False,
                        attachments=[],
                    )
                    db.add(msg_obj)
                    page_messages.append(msg_obj)
                    synced += 1

                db.flush()
                extract_resources_for_messages(
                    db, account.user_id, page_messages, commit=False
                )
                db.commit()
                next_url = list_data.get("@odata.nextLink")
                next_params = None
                if not next_url and limit is None:
                    completed_full_scan = True
                if limit is not None and seen >= limit:
                    break

            if completed_full_scan:
                outlook_prefix = f"outlook_{user_tag}_%"
                local_active = (
                    db.query(Message)
                    .filter(
                        Message.account_id == account.id,
                        Message.id.like(outlook_prefix),
                    )
                    .all()
                )
                purge_ids = [m.id for m in local_active if m.id not in active_provider_ids]
                if purge_ids:
                    for i in range(0, len(purge_ids), 500):
                        chunk = purge_ids[i : i + 500]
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
                    db.commit()

        return synced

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
        """Outlook status push (local update only while message IDs are truncated)."""
        return False, None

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
        """Send an email through Microsoft Graph /me/sendMail."""
        headers = {"Authorization": f"Bearer {access_token}"}
        payload = {
            "message": {
                "subject": subject,
                "body": {"contentType": "Text", "content": body_text},
                "toRecipients": [{"emailAddress": {"address": recipient_email}}],
            },
            "saveToSentItems": "true",
        }
        with httpx.Client(timeout=15.0) as http:
            res, headers = http_request_with_refresh(
                http,
                db,
                account,
                "POST",
                "https://graph.microsoft.com/v1.0/me/sendMail",
                headers,
                json_body=payload,
            )
            res.raise_for_status()
        return None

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
        raise RuntimeError(
            "Attachment download is not supported for outlook accounts yet."
        )
