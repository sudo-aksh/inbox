"""WhatsApp-style Group Mail routing, backfill, and reply policy helpers."""

from email.utils import getaddresses
from typing import Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session, joinedload

from app.models import GroupMember, MailGroup, Message


def _extract_addrs(raw_value: Optional[str]) -> set[str]:
    if not raw_value:
        return set()
    return {addr.strip().lower() for _, addr in getaddresses([raw_value]) if addr and "@" in addr}


def resolve_group_id_for_message(
    db: Session,
    *,
    user_id: str,
    sender_email: Optional[str],
    recipient_email: Optional[str],
    subject: str = "",
    thread_id: Optional[str] = None,
    explicit_group_id: Optional[str] = None,
) -> Optional[str]:
    """Match an email to a user's MailGroup via explicit tag, address, thread, or [Group] subject."""
    if explicit_group_id:
        grp = (
            db.query(MailGroup.id)
            .filter(MailGroup.id == explicit_group_id, MailGroup.user_id == user_id)
            .first()
        )
        if grp:
            return grp[0]

    groups = (
        db.query(MailGroup)
        .options(joinedload(MailGroup.members))
        .filter(MailGroup.user_id == user_id)
        .all()
    )
    if not groups:
        return None

    sender_norm = (sender_email or "").strip().lower()
    recipient_addrs = _extract_addrs(recipient_email)

    # 1. Direct group alias match in recipient or sender (mailing-list redistribution)
    for grp in groups:
        grp_email = grp.email_address.strip().lower()
        if grp_email in recipient_addrs or sender_norm == grp_email:
            return grp.id

    # 2. Thread continuity: keep all replies inside an existing group thread grouped
    if thread_id:
        existing = (
            db.query(Message.group_id)
            .filter(
                Message.user_id == user_id,
                Message.thread_id == thread_id,
                Message.group_id.isnot(None),
                Message.is_deleted.is_(False),
            )
            .first()
        )
        if existing and existing[0]:
            return existing[0]

    # 3. Tagged subject `[Group Name]` combined with a group member participant
    subj_lower = (subject or "").lower()
    if subj_lower:
        for grp in groups:
            tag = f"[{grp.name.strip().lower()}]"
            if tag and tag in subj_lower:
                member_emails = {m.email.strip().lower() for m in grp.members}
                if sender_norm in member_emails or bool(recipient_addrs & member_emails):
                    return grp.id

    return None


def backfill_existing_group_messages(db: Session, grp: MailGroup) -> int:
    """Link pre-existing workspace messages matching a group's email or [Name] tag."""
    candidates = (
        db.query(Message)
        .options(joinedload(Message.thread))
        .filter(
            Message.user_id == grp.user_id,
            Message.group_id.is_(None),
            Message.is_deleted.is_(False),
        )
        .all()
    )
    grp_email = grp.email_address.strip().lower()
    tag = f"[{grp.name.strip().lower()}]"
    member_emails = {
        m.email.strip().lower()
        for m in db.query(GroupMember).filter(GroupMember.group_id == grp.id).all()
    }
    matched_thread_ids: set[str] = set()
    updated = 0

    for msg in candidates:
        sender_norm = (msg.sender_email or "").strip().lower()
        recip_addrs = _extract_addrs(msg.recipient_email)
        subj_lower = (msg.thread.subject if msg.thread else "").lower()
        direct = grp_email in recip_addrs or sender_norm == grp_email
        tagged = bool(tag and tag in subj_lower) and (
            sender_norm in member_emails or bool(recip_addrs & member_emails)
        )
        if direct or tagged:
            msg.group_id = grp.id
            matched_thread_ids.add(msg.thread_id)
            updated += 1

    if matched_thread_ids:
        for msg in candidates:
            if msg.group_id is None and msg.thread_id in matched_thread_ids:
                msg.group_id = grp.id
                updated += 1

    if updated:
        db.commit()
    return updated


def resolve_group_delivery_recipients(
    db: Session,
    *,
    user_id: str,
    group_id: Optional[str],
    sender_email: str,
    recipient_email: str,
) -> tuple[list[str], Optional[MailGroup]]:
    """Return individual recipient emails when sending to a MailGroup broadcast list."""
    if not group_id:
        return [recipient_email], None

    grp = (
        db.query(MailGroup)
        .options(joinedload(MailGroup.members))
        .filter(MailGroup.id == group_id, MailGroup.user_id == user_id)
        .first()
    )
    if not grp:
        return [recipient_email], None

    sender_norm = sender_email.strip().lower()
    recip_addrs = _extract_addrs(recipient_email)
    grp_email = grp.email_address.strip().lower()

    # Fan out to individual group members when sending to the group address (or internal alias)
    sending_to_group = grp_email in recip_addrs or not recip_addrs
    if not sending_to_group:
        return [recipient_email], grp

    member_targets: list[str] = []
    seen: set[str] = set()
    for member in grp.members:
        addr = (member.email or "").strip().lower()
        if not addr or "@" not in addr or addr == sender_norm or addr in seen:
            continue
        seen.add(addr)
        member_targets.append(addr)

    if member_targets:
        return member_targets, grp

    if grp_email.endswith(".inboxlens.local"):
        raise HTTPException(
            status_code=400,
            detail=f"Add at least one member email to '{grp.name}' before sending.",
        )
    return [recipient_email], grp


def enforce_group_reply_policy(
    db: Session,
    *,
    user_id: str,
    group_id: Optional[str],
    sender_email: str,
) -> None:
    """Block Member-role replies when group allow_member_replies is disabled."""
    if not group_id:
        return
    grp = (
        db.query(MailGroup)
        .filter(MailGroup.id == group_id, MailGroup.user_id == user_id)
        .first()
    )
    if not grp or grp.allow_member_replies:
        return

    member = (
        db.query(GroupMember)
        .filter(
            GroupMember.group_id == group_id,
            GroupMember.email == sender_email.strip().lower(),
        )
        .first()
    )
    if member and member.role == "Member":
        raise HTTPException(
            status_code=403,
            detail=f"Group '{grp.name}' restricts replies to Owners and Managers.",
        )
