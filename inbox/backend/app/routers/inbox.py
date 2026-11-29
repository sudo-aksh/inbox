"""Multi-user inbox, thread, action tracking, forward, and email send endpoints."""

from datetime import datetime, timezone
import hashlib
import logging
from typing import Literal, Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import Draft, EmailAccount, FollowUpReminder, Message, ResourceItem, Thread, User
from app.routers.users import get_current_user
from app.schemas import (
    ActionListItem,
    ActionStatus,
    ActionStatusUpdateRequest,
    AttachmentOut,
    EmailAnalysisResult,
    EmailListItem,
    ForwardEmailRequest,
    IntentType,
    MessageOut,
    MessageStatusUpdateRequest,
    MessageStatusUpdateResponse,
    PriorityLevel,
    PriorityOverrideRequest,
    ScoreBreakdown,
    SendEmailRequest,
    SendEmailResponse,
    ThreadDetailResponse,
    ThreadIntelligenceResult,
)
from app.services.briefing_service import (
    PRIORITY_RANK,
    message_to_list_item,
    parse_analysis,
)
from app.services.group_service import (
    enforce_group_reply_policy,
    resolve_group_delivery_recipients,
    resolve_group_id_for_message,
)
from app.services.oauth_service import (
    download_gmail_attachment,
    extract_gmail_thread_id,
    send_via_provider,
    sync_message_status_to_provider,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Inbox"])


def _message_to_out(msg: Message) -> MessageOut:
    """Convert ORM Message to detailed MessageOut schema."""
    attachments = []
    for raw in msg.attachments or []:
        try:
            attachments.append(AttachmentOut.model_validate(raw))
        except Exception:
            continue

    return MessageOut(
        id=msg.id,
        account_id=msg.account_id,
        thread_id=msg.thread_id,
        group_id=msg.group_id,
        sender_name=msg.sender_name,
        sender_email=msg.sender_email,
        recipient_email=msg.recipient_email,
        recipient_role=msg.recipient_role,
        body_text=msg.body_text,
        received_at=msg.received_at,
        is_read=msg.is_read,
        is_archived=msg.is_archived,
        is_deleted=msg.is_deleted,
        is_spam=msg.is_spam,
        is_starred=msg.is_starred,
        is_sent=msg.is_sent,
        is_draft=msg.is_draft,
        gmail_category=msg.gmail_category,
        snoozed_until=msg.snoozed_until,
        attachments=attachments,
        ai_analysis=parse_analysis(msg.ai_analysis),
    )


def _deliver_and_record(
    db: Session,
    user_id: str,
    account: EmailAccount,
    thread: Thread,
    recipient_email: str,
    body_text: str,
    draft_id: Optional[str] = None,
    group_id: Optional[str] = None,
) -> SendEmailResponse:
    """Deliver via live provider when OAuth credentials exist, then persist in DB."""
    resolved_group_id = resolve_group_id_for_message(
        db,
        user_id=user_id,
        sender_email=account.email_address,
        recipient_email=recipient_email,
        subject=thread.subject,
        thread_id=thread.id,
        explicit_group_id=group_id,
    )
    enforce_group_reply_policy(
        db,
        user_id=user_id,
        group_id=resolved_group_id,
        sender_email=account.email_address,
    )
    delivery_targets, _ = resolve_group_delivery_recipients(
        db,
        user_id=user_id,
        group_id=resolved_group_id,
        sender_email=account.email_address,
        recipient_email=recipient_email,
    )

    has_live_oauth = bool(account.access_token_enc)
    provider_msg_id: Optional[str] = None
    if has_live_oauth:
        gmail_tid = extract_gmail_thread_id(thread.id, user_id)
        for target_email in delivery_targets:
            try:
                delivered_id = send_via_provider(
                    db=db,
                    account=account,
                    recipient_email=target_email,
                    subject=thread.subject,
                    body_text=body_text,
                    gmail_thread_id=gmail_tid,
                )
                if provider_msg_id is None and delivered_id:
                    provider_msg_id = delivered_id
            except Exception as exc:
                raise HTTPException(
                    status_code=502,
                    detail=f"Failed to send email via {account.provider} to {target_email}: {exc}",
                ) from exc

    now = datetime.now(timezone.utc)
    thread.updated_at = now
    sender_name = account.display_name.split(" (")[0].strip() or account.email_address
    if provider_msg_id and account.provider == "gmail":
        user_tag = hashlib.sha1(user_id.encode("utf-8")).hexdigest()[:8]
        local_msg_id = f"gmail_{user_tag}_{provider_msg_id}"
    else:
        local_msg_id = f"msg_{uuid4().hex[:10]}"

    stored_recipients = ", ".join(delivery_targets)
    sender_addr_lower = account.email_address.strip().lower()
    sent_to_other = any(
        addr.strip().lower() != sender_addr_lower for addr in delivery_targets
    )
    new_msg = Message(
        id=local_msg_id,
        user_id=user_id,
        account_id=account.id,
        thread_id=thread.id,
        group_id=resolved_group_id,
        sender_name=sender_name,
        sender_email=account.email_address,
        recipient_email=stored_recipients[:255],
        body_text=body_text,
        received_at=now,
        is_read=True,
        is_archived=sent_to_other,
        is_deleted=False,
        is_sent=True,
        is_draft=False,
        attachments=[],
        ai_analysis=None,
    )
    db.add(new_msg)

    if draft_id:
        draft = (
            db.query(Draft)
            .filter(Draft.id == draft_id, Draft.user_id == user_id)
            .first()
        )
        if draft:
            draft.status = "sent"
            draft.thread_id = thread.id
            draft.updated_at = now

    db.commit()
    db.refresh(new_msg)
    db.refresh(thread)

    return SendEmailResponse(
        status="sent",
        delivery_mode="live_oauth" if has_live_oauth else "db_recorded",
        recipient_count=len(delivery_targets),
        delivered_recipients=delivery_targets,
        message=_message_to_out(new_msg),
        thread_id=thread.id,
        thread_updated_at=thread.updated_at,
    )


EmailFolder = Literal[
    "inbox",
    "primary",
    "starred",
    "snoozed",
    "sent",
    "drafts",
    "purchases",
    "promotions",
    "updates",
    "social",
    "archived",
    "spam",
    "bin",
    "all",
]

_PURCHASE_KEYWORDS = (
    "order",
    "receipt",
    "invoice",
    "payment",
    "shipped",
    "shipping",
    "delivery",
    "delivered",
    "tracking",
    "purchase",
    "transaction",
    "subscription",
)


@router.get("/emails", response_model=list[EmailListItem])
def list_emails(
    account_id: Optional[str] = Query(default=None),
    group_id: Optional[str] = Query(default=None),
    folder: Optional[EmailFolder] = Query(default=None),
    priority: Optional[PriorityLevel] = Query(default=None),
    intent: Optional[IntentType] = Query(default=None),
    search: Optional[str] = Query(default=None),
    include_archived: bool = Query(default=False),
    archived_only: bool = Query(default=False),
    is_spam: Optional[bool] = Query(default=False),
    requires_reply: Optional[bool] = Query(default=None),
    is_unread_only: bool = Query(default=False),
    has_attachments: Optional[bool] = Query(default=None),
    sort_by: Literal["priority", "recent"] = Query(default="priority"),
    limit: Optional[int] = Query(default=None, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[EmailListItem]:
    """Return unified inbox or Gmail-style folder messages owned by the authenticated user."""
    now_utc = datetime.now(timezone.utc)
    query = (
        db.query(Message)
        .options(joinedload(Message.account), joinedload(Message.thread))
        .join(Thread, Message.thread_id == Thread.id)
        .filter(Message.user_id == current_user.id)
    )

    if account_id:
        query = query.filter(Message.account_id == account_id)

    if group_id:
        query = query.filter(Message.group_id == group_id)

    if folder == "bin":
        query = query.filter(Message.is_deleted.is_(True))
    elif folder == "drafts":
        query = query.filter(Message.is_deleted.is_(False), Message.is_draft.is_(True))
    elif folder == "sent":
        query = query.filter(
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_sent.is_(True),
        )
    elif folder == "starred":
        query = query.filter(
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_starred.is_(True),
        )
    elif folder == "snoozed":
        query = query.filter(
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.snoozed_until.isnot(None),
            Message.snoozed_until > now_utc,
        )
    elif folder == "spam":
        query = query.filter(
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_spam.is_(True),
        )
    elif folder == "archived":
        query = query.filter(
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_spam.is_(False),
            Message.is_archived.is_(True),
            Message.is_sent.is_(False),
        )
    elif folder in ("promotions", "updates", "social"):
        query = query.filter(
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_spam.is_(False),
            Message.is_archived.is_(False),
            Message.gmail_category == folder,
        )
    elif folder == "purchases":
        purchase_clauses = [
            Message.gmail_category == "updates",
            *[Thread.subject.ilike(f"%{kw}%") for kw in _PURCHASE_KEYWORDS],
            *[Message.sender_name.ilike(f"%{kw}%") for kw in ("amazon", "flipkart", "stripe", "razorpay", "paypal", "billing", "orders", "receipt")],
        ]
        query = query.filter(
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_spam.is_(False),
            or_(*purchase_clauses),
        )
    elif folder in ("inbox", "primary"):
        query = query.filter(
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_sent.is_(False),
            Message.is_spam.is_(False),
            Message.is_archived.is_(False),
            or_(Message.snoozed_until.is_(None), Message.snoozed_until <= now_utc),
            or_(Message.gmail_category.is_(None), Message.gmail_category == "personal"),
        )
    elif folder == "all":
        query = query.filter(
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_spam.is_(False),
        )
    else:
        query = query.filter(Message.is_deleted.is_(False), Message.is_draft.is_(False))
        if archived_only:
            query = query.filter(Message.is_archived.is_(True), Message.is_sent.is_(False))
        elif not include_archived and is_spam is not True:
            query = query.filter(
                Message.is_sent.is_(False),
                Message.is_archived.is_(False),
                or_(Message.snoozed_until.is_(None), Message.snoozed_until <= now_utc),
                or_(Message.gmail_category.is_(None), Message.gmail_category == "personal"),
            )

        if is_spam is not None:
            query = query.filter(Message.is_spam.is_(is_spam))

    if is_unread_only:
        query = query.filter(Message.is_read.is_(False))

    if search and search.strip():
        pattern = f"%{search.strip()}%"
        query = query.filter(
            or_(
                Thread.subject.ilike(pattern),
                Message.sender_name.ilike(pattern),
                Message.sender_email.ilike(pattern),
                Message.body_text.ilike(pattern),
            )
        )

    has_post_filters = any(
        val is not None for val in (priority, intent, requires_reply, has_attachments)
    )
    can_sql_paginate = sort_by == "recent" and not has_post_filters

    ordered_query = query.order_by(Message.received_at.desc())
    if can_sql_paginate:
        if offset:
            ordered_query = ordered_query.offset(offset)
        if limit is not None:
            ordered_query = ordered_query.limit(limit)

    messages = ordered_query.all()
    items = [message_to_list_item(msg) for msg in messages]

    if priority is not None:
        items = [item for item in items if item.priority_level == priority]

    if intent is not None:
        items = [item for item in items if item.intent == intent]

    if requires_reply is not None:
        items = [item for item in items if item.requires_reply is requires_reply]

    if has_attachments is not None:
        items = [item for item in items if item.has_attachments is has_attachments]

    if sort_by == "priority":
        items.sort(
            key=lambda item: (
                PRIORITY_RANK.get(item.priority_level, 9)
                if item.priority_level is not None
                else 2.5,
                -(item.total_score if item.total_score is not None else -1),
                -item.received_at.timestamp(),
            )
        )

    if not can_sql_paginate and (offset or limit is not None):
        end = offset + limit if limit is not None else None
        items = items[offset:end]

    return items


@router.get("/emails/{message_id}/attachments/{attachment_index}")
def download_message_attachment(
    message_id: str,
    attachment_index: int,
    download: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Stream or download an attachment from a synced message."""
    msg = (
        db.query(Message)
        .options(joinedload(Message.account))
        .filter(Message.id == message_id, Message.user_id == current_user.id)
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    attachments = msg.attachments or []
    if attachment_index < 0 or attachment_index >= len(attachments):
        raise HTTPException(status_code=404, detail="Attachment not found")

    att = attachments[attachment_index]
    filename = str(att.get("filename") or f"attachment_{attachment_index}")
    content_type = str(att.get("content_type") or "application/octet-stream")
    attachment_id = att.get("attachment_id")

    try:
        raw_bytes, resolved_name, resolved_type = download_gmail_attachment(
            db=db,
            account=msg.account,
            msg=msg,
            filename=filename,
            content_type=content_type,
            attachment_id=attachment_id,
            attachment_index=attachment_index,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    safe_name = resolved_name.replace('"', "").replace("\n", " ").replace("\r", " ")
    disposition = "attachment" if download else "inline"
    return Response(
        content=raw_bytes,
        media_type=resolved_type,
        headers={"Content-Disposition": f'{disposition}; filename="{safe_name}"'},
    )


@router.get("/actions", response_model=list[ActionListItem])
def list_actions(
    account_id: Optional[str] = Query(default=None),
    status_filter: Optional[ActionStatus] = Query(default=None, alias="status"),
    assigned_to_user: Optional[bool] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ActionListItem]:
    """Return extracted tasks and deadlines across active user messages."""
    query = (
        db.query(Message)
        .options(joinedload(Message.thread))
        .filter(
            Message.user_id == current_user.id,
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_archived.is_(False),
            Message.is_spam.is_(False),
        )
    )
    if account_id:
        query = query.filter(Message.account_id == account_id)
    messages = query.order_by(Message.received_at.desc()).all()
    results: list[ActionListItem] = []
    for msg in messages:
        analysis = parse_analysis(msg.ai_analysis)
        if not analysis:
            continue
        for idx, act in enumerate(analysis.actions):
            if status_filter is not None and act.status != status_filter:
                continue
            if assigned_to_user is not None and act.is_assigned_to_user is not assigned_to_user:
                continue
            results.append(
                ActionListItem(
                    message_id=msg.id,
                    thread_id=msg.thread_id,
                    action_index=idx,
                    subject=msg.thread.subject,
                    sender_name=msg.sender_name,
                    sender_email=msg.sender_email,
                    priority_level=analysis.priority_level,
                    task=act.task,
                    due_date_iso=act.due_date_iso,
                    deadline_text=act.deadline_text,
                    is_assigned_to_user=act.is_assigned_to_user,
                    confidence=act.confidence,
                    status=act.status,
                )
            )
    results.sort(key=lambda a: PRIORITY_RANK.get(a.priority_level or "LOW", 9))
    return results


@router.get("/threads/{thread_id}", response_model=ThreadDetailResponse)
def get_thread_detail(
    thread_id: str,
    include_deleted: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ThreadDetailResponse:
    """Return thread metadata, cached thread intelligence, and chronological messages."""
    thread = (
        db.query(Thread)
        .options(joinedload(Thread.messages))
        .filter(Thread.id == thread_id, Thread.user_id == current_user.id)
        .first()
    )
    if not thread:
        raise HTTPException(status_code=404, detail="Thread not found")

    live_messages = sorted(
        (m for m in thread.messages if include_deleted or not m.is_deleted),
        key=lambda m: m.received_at,
    )

    parsed_intel: Optional[ThreadIntelligenceResult] = None
    if thread.thread_intelligence:
        try:
            parsed_intel = ThreadIntelligenceResult.model_validate(
                thread.thread_intelligence
            )
        except Exception:
            parsed_intel = None

    return ThreadDetailResponse(
        thread_id=thread.id,
        subject=thread.subject,
        updated_at=thread.updated_at,
        thread_intelligence=parsed_intel,
        messages=[_message_to_out(m) for m in live_messages],
    )


@router.patch("/emails/{message_id}/status", response_model=MessageStatusUpdateResponse)
def update_email_status(
    message_id: str,
    payload: MessageStatusUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageStatusUpdateResponse:
    """Mark a user message read/unread, archived, starred, snoozed, spam, or bin (two-way)."""
    msg = (
        db.query(Message)
        .options(joinedload(Message.account))
        .filter(Message.id == message_id, Message.user_id == current_user.id)
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    effective_archived = payload.is_archived
    if payload.is_read is not None:
        msg.is_read = payload.is_read
    if payload.is_archived is not None:
        msg.is_archived = payload.is_archived
    if payload.is_deleted is not None:
        msg.is_deleted = payload.is_deleted
        if payload.is_deleted is False and payload.is_archived is None:
            msg.is_archived = False
            effective_archived = False
    if payload.is_spam is not None:
        msg.is_spam = payload.is_spam
        if payload.is_spam and payload.is_archived is None:
            msg.is_archived = False
    if payload.is_starred is not None:
        msg.is_starred = payload.is_starred
    if payload.clear_snooze:
        msg.snoozed_until = None
    elif payload.snoozed_until is not None:
        msg.snoozed_until = payload.snoozed_until

    db.commit()
    db.refresh(msg)

    provider_synced = False
    provider_note: Optional[str] = None
    if msg.account and not msg.account.is_demo and msg.account.access_token_enc:
        try:
            provider_synced, provider_note = sync_message_status_to_provider(
                db=db,
                account=msg.account,
                msg=msg,
                is_read=payload.is_read,
                is_archived=effective_archived,
                is_deleted=payload.is_deleted,
                is_spam=payload.is_spam,
                is_starred=payload.is_starred,
            )
        except Exception as exc:
            logger.warning("Two-way provider status sync failed for %s: %s", msg.id, exc)
            provider_note = f"Updated locally; {msg.account.provider} sync failed."

    return MessageStatusUpdateResponse(
        status="updated",
        message_id=msg.id,
        is_read=msg.is_read,
        is_archived=msg.is_archived,
        is_deleted=msg.is_deleted,
        is_spam=msg.is_spam,
        is_starred=msg.is_starred,
        snoozed_until=msg.snoozed_until,
        provider_synced=provider_synced,
        provider_note=provider_note,
    )


def _hard_delete_messages(db: Session, user_id: str, msg_ids: list[str]) -> int:
    if not msg_ids:
        return 0
    thread_ids = {
        tid
        for (tid,) in db.query(Message.thread_id)
        .filter(Message.user_id == user_id, Message.id.in_(msg_ids))
        .all()
    }
    for i in range(0, len(msg_ids), 500):
        chunk = msg_ids[i : i + 500]
        db.query(FollowUpReminder).filter(
            FollowUpReminder.user_id == user_id,
            FollowUpReminder.message_id.in_(chunk),
        ).update({"message_id": None}, synchronize_session=False)
        db.query(ResourceItem).filter(
            ResourceItem.user_id == user_id,
            ResourceItem.id.like("res_auto_%"),
            ResourceItem.message_id.in_(chunk),
        ).delete(synchronize_session=False)
        db.query(ResourceItem).filter(
            ResourceItem.user_id == user_id,
            ResourceItem.message_id.in_(chunk),
        ).update({"message_id": None}, synchronize_session=False)
        db.query(Message).filter(
            Message.user_id == user_id,
            Message.id.in_(chunk),
        ).delete(synchronize_session=False)
    db.flush()
    for tid in thread_ids:
        has_msgs = db.query(Message.id).filter(Message.thread_id == tid).first()
        if has_msgs is None:
            thr = db.query(Thread).filter(Thread.id == tid, Thread.user_id == user_id).first()
            if thr and not thr.drafts:
                db.delete(thr)
    db.commit()
    return len(msg_ids)


@router.delete("/emails/{message_id}/permanent")
def permanently_delete_email(
    message_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """Remove a message from Inbox Lens permanently (intended for Bin items)."""
    msg = (
        db.query(Message)
        .filter(Message.id == message_id, Message.user_id == current_user.id)
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")
    _hard_delete_messages(db, current_user.id, [msg.id])
    return {"status": "deleted", "message_id": message_id}


@router.post("/emails/bin/empty")
def empty_bin(
    account_id: Optional[str] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, int | str]:
    """Remove all Bin (is_deleted=True) messages from Inbox Lens locally."""
    query = db.query(Message.id).filter(
        Message.user_id == current_user.id,
        Message.is_deleted.is_(True),
    )
    if account_id:
        query = query.filter(Message.account_id == account_id)
    ids = [mid for (mid,) in query.all()]
    removed = _hard_delete_messages(db, current_user.id, ids)
    return {"status": "emptied", "removed_count": removed}


_PRIORITY_SCORE_BANDS: dict[str, tuple[int, int, int]] = {
    "CRITICAL": (90, 85, 100),
    "HIGH": (75, 65, 84),
    "MEDIUM": (50, 35, 64),
    "LOW": (20, 0, 34),
}

_PRIORITY_MANUAL_BREAKDOWNS: dict[str, tuple[int, int, int, int, int, int]] = {
    "CRITICAL": (23, 18, 13, 13, 13, 10),
    "HIGH": (19, 15, 11, 11, 11, 8),
    "MEDIUM": (13, 10, 8, 7, 7, 5),
    "LOW": (5, 4, 3, 3, 3, 2),
}


@router.patch("/emails/{message_id}/priority", response_model=EmailAnalysisResult)
def override_email_priority(
    message_id: str,
    payload: PriorityOverrideRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EmailAnalysisResult:
    """Allow the user to manually override AI priority classification and record feedback."""
    msg = (
        db.query(Message)
        .filter(Message.id == message_id, Message.user_id == current_user.id)
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    default_score, low_band, high_band = _PRIORITY_SCORE_BANDS[payload.priority_level]
    cleaned_feedback = payload.user_feedback.strip() if payload.user_feedback else None

    existing = parse_analysis(msg.ai_analysis)
    if existing is None:
        urg, imp, snd, act, ddl, thr_ctx = _PRIORITY_MANUAL_BREAKDOWNS[payload.priority_level]
        existing = EmailAnalysisResult(
            summary_bullets=[" ".join(msg.body_text.strip().split())[:160] or "Manual priority set."],
            intent="question",
            priority_level=payload.priority_level,
            total_score=default_score,
            score_breakdown=ScoreBreakdown(
                urgency=urg,
                importance=imp,
                sender_relevance=snd,
                action_required=act,
                deadline_proximity=ddl,
                thread_context=thr_ctx,
            ),
            why_it_matters=[cleaned_feedback or "Priority manually classified by user."],
            evidence_quotes=[],
            actions=[],
            requires_reply=False,
            is_user_overridden=True,
            user_feedback=cleaned_feedback,
        )
    else:
        data = existing.model_dump()
        data["priority_level"] = payload.priority_level
        if not (low_band <= int(data.get("total_score", 50)) <= high_band):
            data["total_score"] = default_score
        data["is_user_overridden"] = True
        if payload.user_feedback is not None:
            data["user_feedback"] = cleaned_feedback
        existing = EmailAnalysisResult.model_validate(data)

    msg.ai_analysis = existing.model_dump()
    db.commit()
    return existing


@router.patch(
    "/emails/{message_id}/actions/{action_index}", response_model=EmailAnalysisResult
)
def update_action_status(
    message_id: str,
    action_index: int,
    payload: ActionStatusUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EmailAnalysisResult:
    """Update the workflow status of an extracted action item on a user message."""
    msg = (
        db.query(Message)
        .filter(Message.id == message_id, Message.user_id == current_user.id)
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    analysis = parse_analysis(msg.ai_analysis)
    if analysis is None:
        raise HTTPException(
            status_code=400, detail="Message has no AI analysis actions yet"
        )
    if action_index < 0 or action_index >= len(analysis.actions):
        raise HTTPException(status_code=404, detail="Action index out of range")

    data = analysis.model_dump()
    data["actions"][action_index]["status"] = payload.status
    updated = EmailAnalysisResult.model_validate(data)
    msg.ai_analysis = updated.model_dump()
    db.commit()
    return updated


@router.post(
    "/emails/send",
    response_model=SendEmailResponse,
    status_code=status.HTTP_201_CREATED,
)
def send_email(
    payload: SendEmailRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SendEmailResponse:
    """User-approved send boundary: appends reply to thread or starts a new thread."""
    account = (
        db.query(EmailAccount)
        .filter(
            EmailAccount.id == payload.account_id,
            EmailAccount.user_id == current_user.id,
        )
        .first()
    )
    if not account:
        raise HTTPException(status_code=404, detail="Email account not found")

    now = datetime.now(timezone.utc)
    if payload.thread_id:
        thread = (
            db.query(Thread)
            .filter(Thread.id == payload.thread_id, Thread.user_id == current_user.id)
            .first()
        )
        if not thread:
            raise HTTPException(status_code=404, detail="Thread not found")
    else:
        thread = Thread(
            id=f"thr_{uuid4().hex[:10]}",
            user_id=current_user.id,
            subject=payload.subject.strip(),
            updated_at=now,
            thread_intelligence=None,
        )
        db.add(thread)
        db.flush()

    return _deliver_and_record(
        db=db,
        user_id=current_user.id,
        account=account,
        thread=thread,
        recipient_email=payload.recipient_email.strip(),
        body_text=payload.body_text,
        draft_id=payload.draft_id,
        group_id=payload.group_id,
    )


@router.post(
    "/emails/forward",
    response_model=SendEmailResponse,
    status_code=status.HTTP_201_CREATED,
)
def forward_email(
    payload: ForwardEmailRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> SendEmailResponse:
    """Forward an existing message owned by the user into a new thread."""
    orig = (
        db.query(Message)
        .options(joinedload(Message.account), joinedload(Message.thread))
        .filter(
            Message.id == payload.message_id,
            Message.user_id == current_user.id,
        )
        .first()
    )
    if not orig:
        raise HTTPException(status_code=404, detail="Message not found")

    target_account_id = payload.account_id or orig.account_id
    account = (
        db.query(EmailAccount)
        .filter(
            EmailAccount.id == target_account_id,
            EmailAccount.user_id == current_user.id,
        )
        .first()
    )
    if not account:
        raise HTTPException(status_code=404, detail="Email account not found")

    orig_subject = orig.thread.subject
    fwd_subject = (
        orig_subject if orig_subject.lower().startswith("fwd:") else f"Fwd: {orig_subject}"
    )
    note_block = f"{payload.note.strip()}\n\n" if payload.note.strip() else ""
    fwd_body = (
        f"{note_block}"
        f"---------- Forwarded message ---------\n"
        f"From: {orig.sender_name} <{orig.sender_email}>\n"
        f"Date: {orig.received_at.isoformat()}\n"
        f"Subject: {orig_subject}\n"
        f"To: {orig.recipient_email}\n\n"
        f"{orig.body_text}"
    )

    thread = Thread(
        id=f"thr_{uuid4().hex[:10]}",
        user_id=current_user.id,
        subject=fwd_subject,
        updated_at=datetime.now(timezone.utc),
        thread_intelligence=None,
    )
    db.add(thread)
    db.flush()

    return _deliver_and_record(
        db=db,
        user_id=current_user.id,
        account=account,
        thread=thread,
        recipient_email=payload.recipient_email.strip(),
        body_text=fwd_body,
    )
