"""Multi-user draft CRUD endpoints for reviewing, editing, and discarding drafts."""

from datetime import datetime, timezone
from typing import Literal, Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Draft, EmailAccount, Thread, User
from app.routers.users import get_current_user
from app.schemas import DraftCreateRequest, DraftOut, DraftUpdateRequest

router = APIRouter(tags=["Drafts"])


def _draft_to_out(draft: Draft) -> DraftOut:
    return DraftOut(
        id=draft.id,
        account_id=draft.account_id,
        thread_id=draft.thread_id,
        recipient_email=draft.recipient_email,
        subject=draft.subject,
        body_text=draft.body_text,
        tone=draft.tone,
        status=draft.status,
        created_at=draft.created_at,
        updated_at=draft.updated_at,
    )


@router.get("", response_model=list[DraftOut])
def list_drafts(
    status_filter: Optional[Literal["draft", "sent", "discarded"]] = Query(
        default="draft", alias="status"
    ),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[DraftOut]:
    """List persisted drafts owned by current_user."""
    query = db.query(Draft).filter(Draft.user_id == current_user.id)
    if status_filter is not None:
        query = query.filter(Draft.status == status_filter)
    drafts = query.order_by(Draft.updated_at.desc()).all()
    return [_draft_to_out(d) for d in drafts]


@router.post("", response_model=DraftOut, status_code=status.HTTP_201_CREATED)
def create_draft(
    payload: DraftCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DraftOut:
    """Save a manual or edited draft."""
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
    if payload.thread_id:
        thread = (
            db.query(Thread)
            .filter(Thread.id == payload.thread_id, Thread.user_id == current_user.id)
            .first()
        )
        if not thread:
            raise HTTPException(status_code=404, detail="Thread not found")

    now = datetime.now(timezone.utc)
    draft = Draft(
        id=f"drf_{uuid4().hex[:10]}",
        user_id=current_user.id,
        account_id=payload.account_id,
        thread_id=payload.thread_id,
        recipient_email=payload.recipient_email,
        subject=payload.subject,
        body_text=payload.body_text,
        tone=payload.tone,
        status="draft",
        created_at=now,
        updated_at=now,
    )
    db.add(draft)
    db.commit()
    db.refresh(draft)
    return _draft_to_out(draft)


@router.patch("/{draft_id}", response_model=DraftOut)
def update_draft(
    draft_id: str,
    payload: DraftUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DraftOut:
    """Update draft content, recipient, subject, tone, or status."""
    draft = (
        db.query(Draft)
        .filter(Draft.id == draft_id, Draft.user_id == current_user.id)
        .first()
    )
    if not draft:
        raise HTTPException(status_code=404, detail="Draft not found")

    if payload.recipient_email is not None:
        draft.recipient_email = payload.recipient_email
    if payload.subject is not None:
        draft.subject = payload.subject
    if payload.body_text is not None:
        draft.body_text = payload.body_text
    if payload.tone is not None:
        draft.tone = payload.tone
    if payload.status is not None:
        draft.status = payload.status
    draft.updated_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(draft)
    return _draft_to_out(draft)


@router.delete("/{draft_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_draft(
    draft_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Permanently delete a draft owned by current_user."""
    draft = (
        db.query(Draft)
        .filter(Draft.id == draft_id, Draft.user_id == current_user.id)
        .first()
    )
    if not draft:
        raise HTTPException(status_code=404, detail="Draft not found")
    db.delete(draft)
    db.commit()
