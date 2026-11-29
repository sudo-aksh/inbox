"""Aggregation helpers for unified inbox items and daily AI briefing."""

from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.models import Draft, EmailAccount, FollowUpReminder, Message, Thread
from app.schemas import (
    BriefingCounts,
    BriefingDeadlineItem,
    BriefingResponse,
    BriefingWaitingItem,
    DraftOut,
    EmailAnalysisResult,
    EmailListItem,
    FollowUpOut,
    PriorityLevel,
)

PRIORITY_RANK: dict[str, int] = {
    "CRITICAL": 0,
    "HIGH": 1,
    "MEDIUM": 2,
    "LOW": 3,
}


def parse_analysis(raw: Optional[dict]) -> Optional[EmailAnalysisResult]:
    """Safely parse cached JSONB ai_analysis into EmailAnalysisResult."""
    if not raw:
        return None
    try:
        return EmailAnalysisResult.model_validate(raw)
    except Exception:
        return None


def message_to_list_item(msg: Message) -> EmailListItem:
    """Convert an ORM Message (with account & thread loaded) into EmailListItem."""
    analysis = parse_analysis(msg.ai_analysis)
    snippet = " ".join(msg.body_text.strip().split())[:140]
    attachments = msg.attachments or []
    ai_summary_short = None
    priority_level: Optional[PriorityLevel] = None
    total_score: Optional[int] = None
    intent = None
    requires_reply = None
    has_action = False
    deadline_text = None
    uncertainty_flag = None

    if analysis:
        ai_summary_short = analysis.summary_bullets[0] if analysis.summary_bullets else None
        priority_level = analysis.priority_level
        total_score = analysis.total_score
        intent = analysis.intent
        requires_reply = analysis.requires_reply
        uncertainty_flag = analysis.uncertainty_flag

        active_actions = [
            a for a in analysis.actions if a.status not in ("completed", "dismissed")
        ]
        has_action = len(active_actions) > 0
        for act in active_actions:
            if act.deadline_text and act.deadline_text.lower() not in ("none stated", "none", ""):
                deadline_text = act.deadline_text
                break

    return EmailListItem(
        id=msg.id,
        thread_id=msg.thread_id,
        account_id=msg.account_id,
        group_id=msg.group_id,
        provider=msg.account.provider,
        account_email=msg.account.email_address,
        is_demo=msg.account.is_demo,
        sender_name=msg.sender_name,
        sender_email=msg.sender_email,
        recipient_email=msg.recipient_email,
        recipient_role=msg.recipient_role,
        subject=msg.thread.subject,
        snippet=snippet,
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
        has_attachments=len(attachments) > 0,
        attachment_count=len(attachments),
        ai_summary_short=ai_summary_short,
        priority_level=priority_level,
        total_score=total_score,
        intent=intent,
        requires_reply=requires_reply,
        has_action=has_action,
        deadline_text=deadline_text,
        uncertainty_flag=uncertainty_flag,
    )


def _is_overdue_iso(due_date_iso: Optional[str], now_utc: datetime) -> bool:
    """Check whether an ISO-8601 date/datetime string is strictly in the past."""
    if not due_date_iso:
        return False
    try:
        parsed = datetime.fromisoformat(due_date_iso.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed < now_utc
    except ValueError:
        return False


def build_briefing(
    db: Session, user_id: str, account_id: Optional[str] = None
) -> BriefingResponse:
    """Aggregate active inbox metrics, deadlines, pending replies, drafts, and follow-ups for a user."""
    now_utc = datetime.now(timezone.utc)
    account_emails = {
        acc.email_address.lower()
        for acc in db.query(EmailAccount).filter(EmailAccount.user_id == user_id).all()
    }

    msg_query = (
        db.query(Message)
        .options(joinedload(Message.account), joinedload(Message.thread))
        .filter(
            Message.user_id == user_id,
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_sent.is_(False),
            Message.is_archived.is_(False),
            Message.is_spam.is_(False),
            or_(Message.snoozed_until.is_(None), Message.snoozed_until <= now_utc),
            or_(Message.gmail_category.is_(None), Message.gmail_category == "personal"),
        )
    )
    if account_id:
        msg_query = msg_query.filter(Message.account_id == account_id)

    active_messages = msg_query.order_by(Message.received_at.desc()).all()

    critical_count = 0
    high_count = 0
    top_priority_items: list[EmailListItem] = []
    secondary_analyzed_items: list[EmailListItem] = []
    unanalyzed_items: list[EmailListItem] = []
    pending_replies: list[EmailListItem] = []
    upcoming_deadlines: list[BriefingDeadlineItem] = []
    overdue_count = 0

    for msg in active_messages:
        item = message_to_list_item(msg)
        analysis = parse_analysis(msg.ai_analysis)
        if not analysis:
            unanalyzed_items.append(item)
            continue

        if analysis.priority_level == "CRITICAL":
            critical_count += 1
            top_priority_items.append(item)
        elif analysis.priority_level == "HIGH":
            high_count += 1
            top_priority_items.append(item)
        else:
            secondary_analyzed_items.append(item)

        if (
            analysis.requires_reply
            and msg.sender_email.lower() not in account_emails
        ):
            pending_replies.append(item)

        for action in analysis.actions:
            if action.status in ("completed", "dismissed"):
                continue
            is_overdue = action.status == "overdue" or _is_overdue_iso(
                action.due_date_iso, now_utc
            )
            if is_overdue:
                overdue_count += 1
            has_deadline = bool(
                action.due_date_iso
                or (
                    action.deadline_text
                    and action.deadline_text.lower() not in ("none stated", "none", "")
                )
            )
            if has_deadline or is_overdue:
                upcoming_deadlines.append(
                    BriefingDeadlineItem(
                        message_id=msg.id,
                        thread_id=msg.thread_id,
                        subject=msg.thread.subject,
                        sender_name=msg.sender_name,
                        task=action.task,
                        due_date_iso=action.due_date_iso,
                        deadline_text=action.deadline_text,
                        status="overdue" if is_overdue else action.status,
                        priority_level=analysis.priority_level,
                    )
                )

    top_priority_items.sort(
        key=lambda x: (
            PRIORITY_RANK.get(x.priority_level or "LOW", 9),
            -(x.total_score or 0),
        )
    )
    if len(top_priority_items) < 5:
        secondary_analyzed_items.sort(
            key=lambda x: (
                PRIORITY_RANK.get(x.priority_level or "LOW", 9),
                -(x.total_score or 0),
            )
        )
        needed = 5 - len(top_priority_items)
        top_priority_items.extend(secondary_analyzed_items[:needed])

    if len(top_priority_items) < 5 and unanalyzed_items:
        unanalyzed_items.sort(
            key=lambda x: (
                0 if not x.is_read else 1,
                0 if x.sender_email.lower() not in account_emails else 1,
                -x.received_at.timestamp(),
            )
        )
        needed = 5 - len(top_priority_items)
        top_priority_items.extend(unanalyzed_items[:needed])

    threads = (
        db.query(Thread)
        .options(joinedload(Thread.messages))
        .filter(Thread.user_id == user_id)
        .order_by(Thread.updated_at.desc())
        .all()
    )
    waiting_for_others: list[BriefingWaitingItem] = []
    for thread in threads:
        live_msgs = [
            m
            for m in thread.messages
            if not m.is_deleted and not m.is_archived and not m.is_draft and not m.is_spam
        ]
        if not live_msgs:
            continue
        live_msgs.sort(key=lambda m: m.received_at)
        latest_msg = live_msgs[-1]
        ti = thread.thread_intelligence or {}
        waiting_on = ti.get("waiting_on")
        thread_status = ti.get("thread_status") or "Waiting for response"

        latest_is_from_user = latest_msg.sender_email.lower() in account_emails
        ti_waiting_external = bool(
            waiting_on and "user" not in waiting_on.lower()
        )
        if latest_is_from_user or ti_waiting_external:
            recipient_target = waiting_on or latest_msg.recipient_email
            waiting_for_others.append(
                BriefingWaitingItem(
                    thread_id=thread.id,
                    subject=thread.subject,
                    waiting_on=recipient_target,
                    thread_status=thread_status,
                    updated_at=thread.updated_at,
                )
            )

    ready_drafts_query = db.query(Draft).filter(
        Draft.user_id == user_id, Draft.status == "draft"
    )
    if account_id:
        ready_drafts_query = ready_drafts_query.filter(Draft.account_id == account_id)
    ready_drafts = ready_drafts_query.order_by(Draft.updated_at.desc()).all()
    draft_outs = [
        DraftOut(
            id=d.id,
            account_id=d.account_id,
            thread_id=d.thread_id,
            recipient_email=d.recipient_email,
            subject=d.subject,
            body_text=d.body_text,
            tone=d.tone,
            status=d.status,
            created_at=d.created_at,
            updated_at=d.updated_at,
        )
        for d in ready_drafts
    ]

    pending_reminders = (
        db.query(FollowUpReminder)
        .options(joinedload(FollowUpReminder.thread))
        .filter(FollowUpReminder.user_id == user_id, FollowUpReminder.status == "pending")
        .order_by(FollowUpReminder.remind_at.asc())
        .all()
    )
    follow_up_outs = [
        FollowUpOut(
            id=r.id,
            thread_id=r.thread_id,
            thread_subject=r.thread.subject if r.thread else "(Thread)",
            message_id=r.message_id,
            note=r.note,
            remind_at=r.remind_at,
            status=r.status,
            created_at=r.created_at,
        )
        for r in pending_reminders
    ]

    return BriefingResponse(
        generated_at=now_utc,
        counts=BriefingCounts(
            active_inbox=len(active_messages),
            critical=critical_count,
            high=high_count,
            pending_replies=len(pending_replies),
            upcoming_deadlines=len(upcoming_deadlines),
            waiting_for_others=len(waiting_for_others),
            overdue_items=overdue_count,
            drafts_ready_for_review=len(draft_outs),
            active_follow_ups=len(follow_up_outs),
        ),
        top_priority_items=top_priority_items[:10],
        upcoming_deadlines=upcoming_deadlines,
        pending_replies=pending_replies,
        waiting_for_others=waiting_for_others,
        drafts_ready_for_review=draft_outs,
        follow_ups_due=follow_up_outs,
    )
