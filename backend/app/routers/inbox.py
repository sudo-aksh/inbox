"""Multi-user inbox, thread, action tracking, forward, and email send endpoints."""

from datetime import datetime, timezone
from typing import Literal, Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import Draft, EmailAccount, Message, Thread, User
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
from app.services.oauth_service import send_via_provider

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
        is_spam=msg.is_spam,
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
) -> SendEmailResponse:
    """Deliver via live provider when OAuth credentials exist, then persist in DB."""
    has_live_oauth = bool(account.access_token_enc)
    if has_live_oauth:
        try:
            send_via_provider(
                db=db,
                account=account,
                recipient_email=recipient_email,
                subject=thread.subject,
                body_text=body_text,
            )
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Failed to send email via {account.provider}: {exc}",
            ) from exc

    now = datetime.now(timezone.utc)
    thread.updated_at = now
    sender_name = account.display_name.split(" (")[0].strip() or account.email_address
    new_msg = Message(
        id=f"msg_{uuid4().hex[:10]}",
        user_id=user_id,
        account_id=account.id,
        thread_id=thread.id,
        sender_name=sender_name,
        sender_email=account.email_address,
        recipient_email=recipient_email,
        body_text=body_text,
        received_at=now,
        is_read=True,
        is_archived=False,
        is_deleted=False,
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
        message=_message_to_out(new_msg),
        thread_id=thread.id,
        thread_updated_at=thread.updated_at,
    )


@router.get("/emails", response_model=list[EmailListItem])
def list_emails(
    account_id: Optional[str] = Query(default=None),
    group_id: Optional[str] = Query(default=None),
    priority: Optional[PriorityLevel] = Query(default=None),
    intent: Optional[IntentType] = Query(default=None),
    search: Optional[str] = Query(default=None),
    include_archived: bool = Query(default=False),
    is_spam: Optional[bool] = Query(default=False),
    requires_reply: Optional[bool] = Query(default=None),
    is_unread_only: bool = Query(default=False),
    has_attachments: Optional[bool] = Query(default=None),
    sort_by: Literal["priority", "recent"] = Query(default="priority"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[EmailListItem]:
    """Return unified inbox messages owned by the authenticated user."""
    query = (
        db.query(Message)
        .options(joinedload(Message.account), joinedload(Message.thread))
        .join(Thread, Message.thread_id == Thread.id)
        .filter(
            Message.user_id == current_user.id,
            Message.is_deleted.is_(False),
        )
    )

    if account_id:
        query = query.filter(Message.account_id == account_id)

    if group_id:
        query = query.filter(Message.group_id == group_id)

    if not include_archived:
        query = query.filter(Message.is_archived.is_(False))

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

    messages = query.order_by(Message.received_at.desc()).all()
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
                PRIORITY_RANK.get(item.priority_level or "LOW", 9),
                -(item.total_score if item.total_score is not None else -1),
                -item.received_at.timestamp(),
            )
        )

    return items


@router.get("/actions", response_model=list[ActionListItem])
def list_actions(
    status_filter: Optional[ActionStatus] = Query(default=None, alias="status"),
    assigned_to_user: Optional[bool] = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ActionListItem]:
    """Return extracted tasks and deadlines across active user messages."""
    messages = (
        db.query(Message)
        .options(joinedload(Message.thread))
        .filter(
            Message.user_id == current_user.id,
            Message.is_deleted.is_(False),
            Message.is_archived.is_(False),
            Message.is_spam.is_(False),
        )
        .order_by(Message.received_at.desc())
        .all()
    )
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
        (m for m in thread.messages if not m.is_deleted),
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
    """Mark a user message read/unread, archived/unarchived, spam, or soft-deleted."""
    msg = (
        db.query(Message)
        .filter(Message.id == message_id, Message.user_id == current_user.id)
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    if payload.is_read is not None:
        msg.is_read = payload.is_read
    if payload.is_archived is not None:
        msg.is_archived = payload.is_archived
    if payload.is_deleted is not None:
        msg.is_deleted = payload.is_deleted
    if payload.is_spam is not None:
        msg.is_spam = payload.is_spam

    db.commit()
    db.refresh(msg)
    return MessageStatusUpdateResponse(
        status="updated",
        message_id=msg.id,
        is_read=msg.is_read,
        is_archived=msg.is_archived,
        is_deleted=msg.is_deleted,
        is_spam=msg.is_spam,
    )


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

    existing = parse_analysis(msg.ai_analysis)
    if existing is None:
        existing = EmailAnalysisResult(
            summary_bullets=[" ".join(msg.body_text.strip().split())[:160] or "Manual priority set."],
            intent="question",
            priority_level=payload.priority_level,
            total_score=50,
            score_breakdown=ScoreBreakdown(
                urgency=10,
                importance=10,
                sender_relevance=10,
                action_required=8,
                deadline_proximity=6,
                thread_context=6,
            ),
            why_it_matters=["Priority manually classified by user."],
            evidence_quotes=[],
            actions=[],
            requires_reply=False,
            is_user_overridden=True,
            user_feedback=payload.user_feedback,
        )
    else:
        data = existing.model_dump()
        data["priority_level"] = payload.priority_level
        data["is_user_overridden"] = True
        if payload.user_feedback is not None:
            data["user_feedback"] = payload.user_feedback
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
