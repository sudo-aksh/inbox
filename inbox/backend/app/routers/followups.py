"""Multi-user follow-up reminders and priority/privacy preference endpoints."""

from datetime import datetime, timezone
from typing import Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import FollowUpReminder, Message, Thread, User
from app.routers.users import get_current_user
from app.schemas import (
    FollowUpCreateRequest,
    FollowUpOut,
    FollowUpStatus,
    FollowUpUpdateRequest,
    UserPreferenceOut,
    UserPreferenceUpdateRequest,
)
from app.services.preferences_service import ensure_default_preferences

router = APIRouter(tags=["Follow-ups & Preferences"])


def _reminder_to_out(rem: FollowUpReminder, subject: str) -> FollowUpOut:
    return FollowUpOut(
        id=rem.id,
        thread_id=rem.thread_id,
        thread_subject=subject,
        message_id=rem.message_id,
        note=rem.note,
        remind_at=rem.remind_at,
        status=rem.status,  # type: ignore[arg-type]
        created_at=rem.created_at,
    )


@router.get("/follow-ups", response_model=list[FollowUpOut])
def list_follow_ups(
    status_filter: Optional[FollowUpStatus] = Query(default=None, alias="status"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[FollowUpOut]:
    """List follow-up reminders owned by current_user."""
    query = (
        db.query(FollowUpReminder)
        .options(joinedload(FollowUpReminder.thread))
        .filter(FollowUpReminder.user_id == current_user.id)
    )
    if status_filter is not None:
        query = query.filter(FollowUpReminder.status == status_filter)
    reminders = query.order_by(FollowUpReminder.remind_at.asc()).all()
    return [
        _reminder_to_out(r, r.thread.subject if r.thread else "(Thread)")
        for r in reminders
    ]


@router.post(
    "/follow-ups",
    response_model=FollowUpOut,
    status_code=status.HTTP_201_CREATED,
)
def create_follow_up(
    payload: FollowUpCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FollowUpOut:
    """Create a follow-up reminder on a thread/message owned by current_user."""
    thread = (
        db.query(Thread)
        .filter(Thread.id == payload.thread_id, Thread.user_id == current_user.id)
        .first()
    )
    if not thread:
        raise HTTPException(status_code=404, detail="Thread not found")
    if payload.message_id:
        msg = (
            db.query(Message)
            .filter(
                Message.id == payload.message_id,
                Message.user_id == current_user.id,
            )
            .first()
        )
        if not msg:
            raise HTTPException(status_code=404, detail="Message not found")

    rem = FollowUpReminder(
        id=f"rem_{uuid4().hex[:10]}",
        user_id=current_user.id,
        thread_id=payload.thread_id,
        message_id=payload.message_id,
        note=payload.note.strip(),
        remind_at=payload.remind_at,
        status="pending",
        created_at=datetime.now(timezone.utc),
    )
    db.add(rem)
    db.commit()
    db.refresh(rem)
    return _reminder_to_out(rem, thread.subject)


@router.patch("/follow-ups/{reminder_id}", response_model=FollowUpOut)
def update_follow_up(
    reminder_id: str,
    payload: FollowUpUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FollowUpOut:
    """Update reminder note, due timestamp, or status."""
    rem = (
        db.query(FollowUpReminder)
        .options(joinedload(FollowUpReminder.thread))
        .filter(
            FollowUpReminder.id == reminder_id,
            FollowUpReminder.user_id == current_user.id,
        )
        .first()
    )
    if not rem:
        raise HTTPException(status_code=404, detail="Follow-up reminder not found")

    if payload.note is not None:
        rem.note = payload.note.strip()
    if payload.remind_at is not None:
        rem.remind_at = payload.remind_at
    if payload.status is not None:
        rem.status = payload.status

    db.commit()
    db.refresh(rem)
    return _reminder_to_out(rem, rem.thread.subject if rem.thread else "(Thread)")


@router.delete("/follow-ups/{reminder_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_follow_up(
    reminder_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Delete a follow-up reminder owned by current_user."""
    rem = (
        db.query(FollowUpReminder)
        .filter(
            FollowUpReminder.id == reminder_id,
            FollowUpReminder.user_id == current_user.id,
        )
        .first()
    )
    if not rem:
        raise HTTPException(status_code=404, detail="Follow-up reminder not found")
    db.delete(rem)
    db.commit()


@router.get("/preferences", response_model=UserPreferenceOut)
def get_preferences(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserPreferenceOut:
    """Return the authenticated user's priority, UI, and AI privacy settings."""
    pref = ensure_default_preferences(db, current_user.id)
    return UserPreferenceOut(
        id=pref.id,
        important_senders=list(pref.important_senders or []),
        important_topics=list(pref.important_topics or []),
        followup_stale_days=pref.followup_stale_days,
        learn_from_feedback=pref.learn_from_feedback,
        ai_processing_enabled=pref.ai_processing_enabled,
        daily_briefing_enabled=pref.daily_briefing_enabled,
        group_low_priority=pref.group_low_priority,
        theme=pref.theme,  # type: ignore[arg-type]
        workspace_settings=dict(pref.workspace_settings or {}),
        updated_at=pref.updated_at,
    )


@router.patch("/preferences", response_model=UserPreferenceOut)
def update_preferences(
    payload: UserPreferenceUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserPreferenceOut:
    """Update the authenticated user's preferences."""
    pref = ensure_default_preferences(db, current_user.id)
    if payload.important_senders is not None:
        pref.important_senders = [s.strip() for s in payload.important_senders if s.strip()]
    if payload.important_topics is not None:
        pref.important_topics = [t.strip() for t in payload.important_topics if t.strip()]
    if payload.followup_stale_days is not None:
        pref.followup_stale_days = payload.followup_stale_days
    if payload.learn_from_feedback is not None:
        pref.learn_from_feedback = payload.learn_from_feedback
    if payload.ai_processing_enabled is not None:
        pref.ai_processing_enabled = payload.ai_processing_enabled
    if payload.daily_briefing_enabled is not None:
        pref.daily_briefing_enabled = payload.daily_briefing_enabled
    if payload.group_low_priority is not None:
        pref.group_low_priority = payload.group_low_priority
    if payload.theme is not None:
        pref.theme = payload.theme
    if payload.workspace_settings is not None:
        pref.workspace_settings = {
            **(pref.workspace_settings or {}),
            **payload.workspace_settings,
        }
    pref.updated_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(pref)
    return UserPreferenceOut(
        id=pref.id,
        important_senders=list(pref.important_senders or []),
        important_topics=list(pref.important_topics or []),
        followup_stale_days=pref.followup_stale_days,
        learn_from_feedback=pref.learn_from_feedback,
        ai_processing_enabled=pref.ai_processing_enabled,
        daily_briefing_enabled=pref.daily_briefing_enabled,
        group_low_priority=pref.group_low_priority,
        theme=pref.theme,  # type: ignore[arg-type]
        workspace_settings=dict(pref.workspace_settings or {}),
        updated_at=pref.updated_at,
    )
