"""Multi-user AI analysis, batch analysis, thread intelligence, and draft endpoints."""

from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import case, or_
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import Draft, EmailAccount, Message, Thread, User
from app.routers.users import get_current_user
from app.schemas import (
    BatchAnalyzeRequest,
    BatchAnalyzeResponse,
    ComposeDraftRequest,
    DraftReplyRequest,
    DraftReplyResponse,
    EmailAnalysisResult,
    FollowUpDraftRequest,
    ThreadIntelligenceResult,
)
from app.services.ai_service import (
    analyze_email_with_llm,
    analyze_thread_with_llm,
    compose_new_draft_with_llm,
    generate_followup_draft_with_llm,
    generate_reply_draft_with_llm,
    is_fallback_analysis,
    is_fallback_thread_intelligence,
)
from app.services.briefing_service import parse_analysis
from app.services.preferences_service import ensure_default_preferences

router = APIRouter(tags=["AI Engine"])


def _prefs_dict(db: Session, user_id: str) -> dict:
    pref = ensure_default_preferences(db, user_id)
    recent_corrections: list[dict[str, str]] = []
    if pref.learn_from_feedback:
        candidates = (
            db.query(Message)
            .options(joinedload(Message.thread))
            .filter(
                Message.user_id == user_id,
                Message.ai_analysis.isnot(None),
                Message.is_deleted.is_(False),
            )
            .order_by(Message.received_at.desc())
            .limit(80)
            .all()
        )
        for m in candidates:
            parsed = parse_analysis(m.ai_analysis)
            if parsed and parsed.is_user_overridden:
                recent_corrections.append(
                    {
                        "sender_email": m.sender_email,
                        "subject": m.thread.subject if m.thread else "(No Subject)",
                        "priority_level": parsed.priority_level,
                        "feedback": parsed.user_feedback or "",
                    }
                )
                if len(recent_corrections) >= 5:
                    break

    return {
        "important_senders": list(pref.important_senders or []),
        "important_topics": list(pref.important_topics or []),
        "ai_processing_enabled": pref.ai_processing_enabled,
        "recent_corrections": recent_corrections,
    }


def _thread_history_map(
    db: Session, user_id: str, target_msgs: list[Message]
) -> dict[str, list[dict]]:
    """Build chronological prior-message context per target message ID."""
    thread_ids = list({m.thread_id for m in target_msgs if m.thread_id})
    if not thread_ids:
        return {}
    all_thread_msgs = (
        db.query(Message)
        .filter(
            Message.user_id == user_id,
            Message.thread_id.in_(thread_ids),
            Message.is_deleted.is_(False),
        )
        .order_by(Message.received_at.asc())
        .all()
    )
    by_thread: dict[str, list[Message]] = {}
    for tm in all_thread_msgs:
        by_thread.setdefault(tm.thread_id, []).append(tm)

    history_map: dict[str, list[dict]] = {}
    for target in target_msgs:
        siblings = by_thread.get(target.thread_id, [])
        prior = [
            {
                "sender_name": s.sender_name,
                "sender_email": s.sender_email,
                "received_at": s.received_at.isoformat(),
                "body_text": s.body_text,
            }
            for s in siblings
            if s.id != target.id and s.received_at <= target.received_at
        ]
        history_map[target.id] = prior
    return history_map


@router.post("/analyze/{message_id}", response_model=EmailAnalysisResult)
def analyze_email(
    message_id: str,
    force_refresh: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> EmailAnalysisResult:
    """Analyze a user's message with the AI engine or return its cached DB assessment."""
    msg = (
        db.query(Message)
        .filter(Message.id == message_id, Message.user_id == current_user.id)
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    prefs = _prefs_dict(db, current_user.id)
    if not force_refresh:
        cached = parse_analysis(msg.ai_analysis)
        if cached is not None and (
            not is_fallback_analysis(cached) or prefs.get("ai_processing_enabled") is False
        ):
            return cached

    thread = (
        db.query(Thread)
        .filter(Thread.id == msg.thread_id, Thread.user_id == current_user.id)
        .first()
    )
    subject = thread.subject if thread else "(No Subject)"
    history_map = _thread_history_map(db, current_user.id, [msg])

    result = analyze_email_with_llm(
        sender_name=msg.sender_name,
        sender_email=msg.sender_email,
        subject=subject,
        body=msg.body_text,
        user_preferences=prefs,
        thread_history=history_map.get(msg.id),
    )
    if not is_fallback_analysis(result):
        msg.ai_analysis = result.model_dump()
        db.commit()
    return result


def analyze_pending_for_user(
    db: Session,
    user_id: str,
    account_id: str | None = None,
    limit: int = 10,
) -> tuple[list[str], dict[str, EmailAnalysisResult]]:
    """Analyze unanalyzed non-deleted emails for a user, prioritizing active inbox items."""
    prefs = _prefs_dict(db, user_id)
    if prefs.get("ai_processing_enabled") is False:
        return [], {}

    query = (
        db.query(Message)
        .options(joinedload(Message.thread))
        .filter(
            Message.user_id == user_id,
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_sent.is_(False),
            Message.ai_analysis.is_(None),
        )
    )
    if account_id:
        query = query.filter(Message.account_id == account_id)

    is_non_primary = case(
        (or_(Message.gmail_category.is_(None), Message.gmail_category == "personal"), 0),
        else_=1,
    )
    pending = (
        query.order_by(
            Message.is_archived.asc(),
            Message.is_spam.asc(),
            is_non_primary.asc(),
            Message.received_at.desc(),
        )
        .limit(limit)
        .all()
    )
    history_map = _thread_history_map(db, user_id, pending)
    analyzed_ids: list[str] = []
    results: dict[str, EmailAnalysisResult] = {}

    for msg in pending:
        res = analyze_email_with_llm(
            sender_name=msg.sender_name,
            sender_email=msg.sender_email,
            subject=msg.thread.subject if msg.thread else "(No Subject)",
            body=msg.body_text,
            user_preferences=prefs,
            thread_history=history_map.get(msg.id),
        )
        if is_fallback_analysis(res):
            continue
        msg.ai_analysis = res.model_dump()
        analyzed_ids.append(msg.id)
        results[msg.id] = res

    if analyzed_ids:
        db.commit()

    return analyzed_ids, results


@router.post("/analyze-pending", response_model=BatchAnalyzeResponse)
def analyze_pending_emails(
    payload: BatchAnalyzeRequest = BatchAnalyzeRequest(),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> BatchAnalyzeResponse:
    """Analyze unanalyzed active emails belonging to current_user in batch."""
    analyzed_ids, results = analyze_pending_for_user(
        db,
        user_id=current_user.id,
        account_id=payload.account_id,
        limit=payload.limit,
    )
    return BatchAnalyzeResponse(
        analyzed_count=len(analyzed_ids),
        message_ids=analyzed_ids,
        results=results,
    )


@router.post("/analyze-thread/{thread_id}", response_model=ThreadIntelligenceResult)
def analyze_thread(
    thread_id: str,
    force_refresh: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ThreadIntelligenceResult:
    """Analyze all chronological messages in a user's thread."""
    thread = (
        db.query(Thread)
        .options(joinedload(Thread.messages))
        .filter(Thread.id == thread_id, Thread.user_id == current_user.id)
        .first()
    )
    if not thread:
        raise HTTPException(status_code=404, detail="Thread not found")

    if not force_refresh and thread.thread_intelligence:
        try:
            cached_intel = ThreadIntelligenceResult.model_validate(thread.thread_intelligence)
            if not is_fallback_thread_intelligence(cached_intel):
                return cached_intel
        except Exception:
            pass

    live_messages = sorted(
        (m for m in thread.messages if not m.is_deleted),
        key=lambda m: m.received_at,
    )
    msg_dicts = [
        {
            "sender_name": m.sender_name,
            "sender_email": m.sender_email,
            "recipient_email": m.recipient_email,
            "received_at": m.received_at.isoformat(),
            "body_text": m.body_text,
        }
        for m in live_messages
    ]

    result = analyze_thread_with_llm(subject=thread.subject, messages=msg_dicts)
    if not is_fallback_thread_intelligence(result):
        thread.thread_intelligence = result.model_dump()
        db.commit()
    return result


@router.post("/draft-reply", response_model=DraftReplyResponse)
def draft_reply(
    payload: DraftReplyRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DraftReplyResponse:
    """Generate a contextual reply draft grounded in thread history and optionally save it."""
    msg = (
        db.query(Message)
        .options(joinedload(Message.account), joinedload(Message.thread))
        .filter(
            Message.id == payload.message_id,
            Message.user_id == current_user.id,
        )
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Message not found")

    thread_messages = (
        db.query(Message)
        .filter(
            Message.thread_id == msg.thread_id,
            Message.user_id == current_user.id,
            Message.is_deleted.is_(False),
        )
        .order_by(Message.received_at.asc())
        .all()
    )
    thread_dicts = [
        {
            "sender_name": m.sender_name,
            "sender_email": m.sender_email,
            "received_at": m.received_at.isoformat(),
            "body_text": m.body_text,
        }
        for m in thread_messages
    ]

    account_name = msg.account.display_name.split(" (")[0].strip()
    generated = generate_reply_draft_with_llm(
        sender_name=msg.sender_name,
        sender_email=msg.sender_email,
        subject=msg.thread.subject,
        thread_messages=thread_dicts,
        tone=payload.tone,
        user_instructions=payload.user_instructions,
        account_display_name=account_name,
    )

    draft_id = None
    if payload.save_draft:
        now = datetime.now(timezone.utc)
        draft_id = f"drf_{uuid4().hex[:10]}"
        db.add(
            Draft(
                id=draft_id,
                user_id=current_user.id,
                thread_id=msg.thread_id,
                account_id=msg.account_id,
                recipient_email=msg.sender_email,
                subject=generated.subject,
                body_text=generated.draft_body,
                tone=payload.tone,
                status="draft",
                created_at=now,
                updated_at=now,
            )
        )
        db.commit()

    return DraftReplyResponse(
        draft_id=draft_id,
        subject=generated.subject,
        draft_body=generated.draft_body,
        placeholders_needed=generated.placeholders_needed,
        grounded_in_thread=generated.grounded_in_thread,
    )


@router.post("/follow-up-draft/{thread_id}", response_model=DraftReplyResponse)
def draft_follow_up(
    thread_id: str,
    payload: FollowUpDraftRequest = FollowUpDraftRequest(),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DraftReplyResponse:
    """Generate a polite follow-up nudge draft for a conversation waiting on others."""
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
    if not live_messages:
        raise HTTPException(status_code=400, detail="Thread has no messages")

    account_emails = {
        acc.email_address.lower()
        for acc in db.query(EmailAccount)
        .filter(EmailAccount.user_id == current_user.id)
        .all()
    }
    latest_msg = live_messages[-1]
    account = (
        db.query(EmailAccount)
        .filter(
            EmailAccount.id == latest_msg.account_id,
            EmailAccount.user_id == current_user.id,
        )
        .first()
    )
    account_name = (
        account.display_name.split(" (")[0].strip() if account else current_user.full_name
    )

    if latest_msg.sender_email.lower() in account_emails:
        target_email = latest_msg.recipient_email
        external_msgs = [
            m for m in live_messages if m.sender_email.lower() == target_email.lower()
        ]
        target_name = (
            external_msgs[-1].sender_name
            if external_msgs
            else target_email.split("@")[0]
        )
    else:
        target_email = latest_msg.sender_email
        target_name = latest_msg.sender_name

    thread_dicts = [
        {
            "sender_name": m.sender_name,
            "sender_email": m.sender_email,
            "received_at": m.received_at.isoformat(),
            "body_text": m.body_text,
        }
        for m in live_messages
    ]
    generated = generate_followup_draft_with_llm(
        recipient_name=target_name,
        recipient_email=target_email,
        subject=thread.subject,
        thread_messages=thread_dicts,
        tone=payload.tone,
        user_instructions=payload.user_instructions,
        account_display_name=account_name,
    )

    draft_id = None
    if payload.save_draft:
        now = datetime.now(timezone.utc)
        draft_id = f"drf_{uuid4().hex[:10]}"
        db.add(
            Draft(
                id=draft_id,
                user_id=current_user.id,
                thread_id=thread.id,
                account_id=latest_msg.account_id,
                recipient_email=target_email,
                subject=generated.subject,
                body_text=generated.draft_body,
                tone=payload.tone,
                status="draft",
                created_at=now,
                updated_at=now,
            )
        )
        db.commit()

    return DraftReplyResponse(
        draft_id=draft_id,
        subject=generated.subject,
        draft_body=generated.draft_body,
        placeholders_needed=generated.placeholders_needed,
        grounded_in_thread=generated.grounded_in_thread,
    )


@router.post("/compose-draft", response_model=DraftReplyResponse)
def compose_draft(
    payload: ComposeDraftRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DraftReplyResponse:
    """Turn short user instructions into a new email draft from scratch."""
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

    account_name = account.display_name.split(" (")[0].strip()
    generated = compose_new_draft_with_llm(
        recipient_email=payload.recipient_email,
        subject=payload.subject,
        instructions=payload.instructions,
        tone=payload.tone,
        account_display_name=account_name,
    )

    draft_id = None
    if payload.save_draft:
        now = datetime.now(timezone.utc)
        draft_id = f"drf_{uuid4().hex[:10]}"
        db.add(
            Draft(
                id=draft_id,
                user_id=current_user.id,
                thread_id=None,
                account_id=account.id,
                recipient_email=payload.recipient_email,
                subject=generated.subject,
                body_text=generated.draft_body,
                tone=payload.tone,
                status="draft",
                created_at=now,
                updated_at=now,
            )
        )
        db.commit()

    return DraftReplyResponse(
        draft_id=draft_id,
        subject=generated.subject,
        draft_body=generated.draft_body,
        placeholders_needed=generated.placeholders_needed,
        grounded_in_thread=generated.grounded_in_thread,
    )
