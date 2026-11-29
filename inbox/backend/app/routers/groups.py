"""Multi-user Group Mail workspace, member management, and group settings endpoints."""

import re
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import GroupMember, MailGroup, Message, User
from app.routers.users import get_current_user
from app.schemas import (
    GroupMemberCreateRequest,
    GroupMemberOut,
    GroupMemberUpdateRequest,
    MailGroupCreateRequest,
    MailGroupDetailOut,
    MailGroupSummaryOut,
    MailGroupUpdateRequest,
)
from app.services.briefing_service import message_to_list_item
from app.services.group_service import backfill_existing_group_messages

router = APIRouter(prefix="/groups", tags=["Group Mail"])


def _compute_initials(name: str) -> str:
    parts = [p[0].upper() for p in name.strip().split() if p]
    return ("".join(parts)[:2] or "GR").upper()


def _group_to_summary(db: Session, grp: MailGroup) -> MailGroupSummaryOut:
    member_count = db.query(GroupMember).filter(GroupMember.group_id == grp.id).count()
    unread_count = (
        db.query(Message)
        .filter(
            Message.group_id == grp.id,
            Message.user_id == grp.user_id,
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_read.is_(False),
        )
        .count()
    )
    return MailGroupSummaryOut(
        id=grp.id,
        name=grp.name,
        initials=grp.initials,
        email_address=grp.email_address,
        member_count=member_count,
        unread_count=unread_count,
        is_private=grp.is_private,
        allow_member_replies=grp.allow_member_replies,
        member_approval_policy=grp.member_approval_policy,
        created_at=grp.created_at,
    )


def _member_to_out(m: GroupMember) -> GroupMemberOut:
    return GroupMemberOut(
        id=m.id,
        group_id=m.group_id,
        name=m.name,
        email=m.email,
        role=m.role,
        joined_at=m.joined_at,
    )


@router.get("", response_model=list[MailGroupSummaryOut])
def list_groups(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[MailGroupSummaryOut]:
    """List mail groups owned by current_user."""
    groups = (
        db.query(MailGroup)
        .filter(MailGroup.user_id == current_user.id)
        .order_by(MailGroup.created_at.asc())
        .all()
    )
    return [_group_to_summary(db, g) for g in groups]


@router.post("", response_model=MailGroupSummaryOut, status_code=status.HTTP_201_CREATED)
def create_group(
    payload: MailGroupCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MailGroupSummaryOut:
    """Create a new shared team mail group owned by current_user."""
    now = datetime.now(timezone.utc)
    raw_email = (payload.email_address or "").strip().lower()
    if not raw_email or "@" not in raw_email:
        slug = re.sub(r"[^a-z0-9]+", "-", payload.name.strip().lower()).strip("-") or "group"
        raw_email = f"{slug}-{uuid4().hex[:4]}@group.inboxlens.local"
    grp = MailGroup(
        id=f"grp_{uuid4().hex[:10]}",
        user_id=current_user.id,
        name=payload.name.strip(),
        initials=_compute_initials(payload.name),
        email_address=raw_email,
        is_private=payload.is_private,
        allow_member_replies=payload.allow_member_replies,
        member_approval_policy=payload.member_approval_policy,
        created_at=now,
    )
    db.add(grp)
    db.flush()
    db.add(
        GroupMember(
            id=f"gm_{uuid4().hex[:10]}",
            group_id=grp.id,
            name=current_user.full_name,
            email=current_user.email,
            role="Owner",
            joined_at=now,
        )
    )
    db.commit()
    db.refresh(grp)
    backfill_existing_group_messages(db, grp)
    return _group_to_summary(db, grp)


@router.get("/{group_id}", response_model=MailGroupDetailOut)
def get_group_detail(
    group_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MailGroupDetailOut:
    """Return group metadata, members, and conversations for current_user's group."""
    grp = (
        db.query(MailGroup)
        .filter(MailGroup.id == group_id, MailGroup.user_id == current_user.id)
        .first()
    )
    if not grp:
        raise HTTPException(status_code=404, detail="Group not found")

    members = (
        db.query(GroupMember)
        .filter(GroupMember.group_id == group_id)
        .order_by(GroupMember.joined_at.asc())
        .all()
    )
    messages = (
        db.query(Message)
        .options(joinedload(Message.account), joinedload(Message.thread))
        .filter(
            Message.group_id == group_id,
            Message.user_id == current_user.id,
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
        )
        .order_by(Message.received_at.desc())
        .all()
    )
    summary = _group_to_summary(db, grp)
    return MailGroupDetailOut(
        **summary.model_dump(),
        members=[_member_to_out(m) for m in members],
        conversations=[message_to_list_item(msg) for msg in messages],
    )


@router.patch("/{group_id}", response_model=MailGroupSummaryOut)
def update_group(
    group_id: str,
    payload: MailGroupUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MailGroupSummaryOut:
    """Update group details, privacy, or reply settings."""
    grp = (
        db.query(MailGroup)
        .filter(MailGroup.id == group_id, MailGroup.user_id == current_user.id)
        .first()
    )
    if not grp:
        raise HTTPException(status_code=404, detail="Group not found")

    if payload.name is not None:
        grp.name = payload.name.strip()
        grp.initials = _compute_initials(grp.name)
    if payload.email_address is not None:
        grp.email_address = payload.email_address.strip().lower()
    if payload.is_private is not None:
        grp.is_private = payload.is_private
    if payload.allow_member_replies is not None:
        grp.allow_member_replies = payload.allow_member_replies
    if payload.member_approval_policy is not None:
        grp.member_approval_policy = payload.member_approval_policy

    db.commit()
    db.refresh(grp)
    backfill_existing_group_messages(db, grp)
    return _group_to_summary(db, grp)


@router.delete("/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_group(
    group_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Delete a mail group owned by current_user."""
    grp = (
        db.query(MailGroup)
        .filter(MailGroup.id == group_id, MailGroup.user_id == current_user.id)
        .first()
    )
    if not grp:
        raise HTTPException(status_code=404, detail="Group not found")
    db.delete(grp)
    db.commit()


@router.post(
    "/{group_id}/members",
    response_model=GroupMemberOut,
    status_code=status.HTTP_201_CREATED,
)
def add_group_member(
    group_id: str,
    payload: GroupMemberCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupMemberOut:
    """Add a member to current_user's mail group."""
    grp = (
        db.query(MailGroup)
        .filter(MailGroup.id == group_id, MailGroup.user_id == current_user.id)
        .first()
    )
    if not grp:
        raise HTTPException(status_code=404, detail="Group not found")

    member = GroupMember(
        id=f"gm_{uuid4().hex[:10]}",
        group_id=group_id,
        name=payload.name.strip(),
        email=payload.email.strip().lower(),
        role=payload.role,
        joined_at=datetime.now(timezone.utc),
    )
    db.add(member)
    db.commit()
    db.refresh(member)
    return _member_to_out(member)


@router.patch("/{group_id}/members/{member_id}", response_model=GroupMemberOut)
def update_group_member(
    group_id: str,
    member_id: str,
    payload: GroupMemberUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupMemberOut:
    """Change a member's role in current_user's group."""
    grp = (
        db.query(MailGroup)
        .filter(MailGroup.id == group_id, MailGroup.user_id == current_user.id)
        .first()
    )
    if not grp:
        raise HTTPException(status_code=404, detail="Group not found")

    member = (
        db.query(GroupMember)
        .filter(GroupMember.id == member_id, GroupMember.group_id == group_id)
        .first()
    )
    if not member:
        raise HTTPException(status_code=404, detail="Group member not found")
    member.role = payload.role
    db.commit()
    db.refresh(member)
    return _member_to_out(member)


@router.delete(
    "/{group_id}/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT
)
def remove_group_member(
    group_id: str,
    member_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Remove a non-Owner member from current_user's group."""
    grp = (
        db.query(MailGroup)
        .filter(MailGroup.id == group_id, MailGroup.user_id == current_user.id)
        .first()
    )
    if not grp:
        raise HTTPException(status_code=404, detail="Group not found")

    member = (
        db.query(GroupMember)
        .filter(GroupMember.id == member_id, GroupMember.group_id == group_id)
        .first()
    )
    if not member:
        raise HTTPException(status_code=404, detail="Group member not found")
    if member.role == "Owner":
        raise HTTPException(status_code=400, detail="Cannot remove group Owner")
    db.delete(member)
    db.commit()
