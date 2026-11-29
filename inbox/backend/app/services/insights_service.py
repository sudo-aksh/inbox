"""Real database aggregations for Insights/Analytics, GreenMail, and Calendar events."""

from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.models import Draft, EmailAccount, Message
from app.schemas import (
    AccountVolumeItem,
    AnalyticsResponse,
    CalendarEventOut,
    DailyVolumePoint,
    GreenMailResponse,
    PriorityDistribution,
)
from app.services.briefing_service import parse_analysis

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
LARGE_ATTACHMENT_BYTES = 500_000


def _compute_avg_response_time(
    messages: list[Message], account_emails: set[str]
) -> str:
    """Compute average response latency across threads from DB timestamps."""
    by_thread: dict[str, list[Message]] = {}
    for m in messages:
        by_thread.setdefault(m.thread_id, []).append(m)

    deltas: list[float] = []
    for thread_msgs in by_thread.values():
        thread_msgs.sort(key=lambda m: m.received_at)
        pending_inbound_at: datetime | None = None
        for m in thread_msgs:
            is_user = m.sender_email.lower() in account_emails
            if not is_user and pending_inbound_at is None:
                pending_inbound_at = m.received_at
            elif is_user and pending_inbound_at is not None:
                diff = (m.received_at - pending_inbound_at).total_seconds()
                if diff >= 0:
                    deltas.append(diff)
                pending_inbound_at = None

    if not deltas:
        return "N/A"
    avg_sec = int(sum(deltas) / len(deltas))
    hours, rem = divmod(avg_sec, 3600)
    mins = rem // 60
    if hours > 0:
        return f"{hours}h {mins}m"
    return f"{mins}m"


def _compute_focus_window(messages: list[Message]) -> str:
    """Find the quietest 2-hour daytime block (8 AM - 6 PM) from DB timestamps."""
    if not messages:
        return "N/A"
    hour_counts = {h: 0 for h in range(24)}
    for m in messages:
        hour_counts[m.received_at.hour] += 1

    best_start = min(
        range(8, 17),
        key=lambda h: hour_counts[h] + hour_counts[h + 1],
    )

    def _fmt(hr: int) -> str:
        suffix = "AM" if hr < 12 else "PM"
        hr12 = hr if hr <= 12 else hr - 12
        return f"{hr12}:00 {suffix}"

    return f"{_fmt(best_start)} - {_fmt(best_start + 2)}"


def build_analytics(
    db: Session,
    user_id: str,
    range_param: Literal["7d", "30d", "90d"] = "7d",
    account_id: Optional[str] = None,
) -> AnalyticsResponse:
    """Compute inbox volume, priority percentages, intent mix, and period bars for a user."""
    now = datetime.now(timezone.utc)
    days_window = 7 if range_param == "7d" else 30 if range_param == "30d" else 90
    cutoff = now - timedelta(days=days_window)

    msg_query = (
        db.query(Message)
        .options(joinedload(Message.account))
        .filter(
            Message.user_id == user_id,
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
        )
    )
    if account_id:
        msg_query = msg_query.filter(Message.account_id == account_id)
    all_messages = msg_query.all()
    messages = [m for m in all_messages if m.received_at >= cutoff]

    all_accounts = db.query(EmailAccount).filter(EmailAccount.user_id == user_id).all()
    account_emails = {acc.email_address.lower() for acc in all_accounts}
    accounts = [a for a in all_accounts if a.id == account_id] if account_id else all_accounts

    drafts_query = db.query(Draft).filter(Draft.user_id == user_id, Draft.status == "draft")
    if account_id:
        drafts_query = drafts_query.filter(Draft.account_id == account_id)
    drafts_ready = drafts_query.count()

    priority_counts = {
        "CRITICAL": 0,
        "HIGH": 0,
        "MEDIUM": 0,
        "LOW": 0,
        "UNANALYZED": 0,
    }
    intent_breakdown: dict[str, int] = {}
    account_counts = {acc.id: 0 for acc in accounts}

    if range_param == "7d":
        bucket_labels = list(WEEKDAYS)
    elif range_param == "30d":
        bucket_labels = ["W1", "W2", "W3", "W4", "Now"]
    else:
        bucket_labels = []
        for offset in (2, 1, 0):
            m_idx = (now.month - 1 - offset) % 12
            bucket_labels.append(MONTH_ABBR[m_idx])

    bucket_counts = {lbl: 0 for lbl in bucket_labels}

    active_messages = 0
    unread_count = 0
    archived_count = 0
    open_actions = 0

    for msg in messages:
        if msg.is_archived:
            archived_count += 1
        elif not msg.is_spam:
            active_messages += 1
            if not msg.is_read:
                unread_count += 1

        if msg.account_id in account_counts:
            account_counts[msg.account_id] += 1

        if range_param == "7d":
            lbl = WEEKDAYS[msg.received_at.weekday()]
            bucket_counts[lbl] += 1
        elif range_param == "30d":
            age_days = max(0, (now - msg.received_at).days)
            if age_days <= 6:
                lbl = "Now"
            elif age_days <= 13:
                lbl = "W4"
            elif age_days <= 20:
                lbl = "W3"
            elif age_days <= 27:
                lbl = "W2"
            else:
                lbl = "W1"
            bucket_counts[lbl] += 1
        else:
            lbl = MONTH_ABBR[msg.received_at.month - 1]
            if lbl in bucket_counts:
                bucket_counts[lbl] += 1

        analysis = parse_analysis(msg.ai_analysis)
        if not analysis:
            priority_counts["UNANALYZED"] += 1
            continue

        priority_counts[analysis.priority_level] += 1
        intent_breakdown[analysis.intent] = intent_breakdown.get(analysis.intent, 0) + 1

        if not msg.is_archived and not msg.is_spam:
            open_actions += sum(
                1 for a in analysis.actions if a.status not in ("completed", "dismissed")
            )

    analyzed_total = sum(
        priority_counts[k] for k in ("CRITICAL", "HIGH", "MEDIUM", "LOW")
    )
    denom = analyzed_total or 1
    percentages = PriorityDistribution(
        critical=round((priority_counts["CRITICAL"] / denom) * 100, 1),
        high=round((priority_counts["HIGH"] / denom) * 100, 1),
        medium=round((priority_counts["MEDIUM"] / denom) * 100, 1),
        low=round((priority_counts["LOW"] / denom) * 100, 1),
    )

    return AnalyticsResponse(
        generated_at=now,
        range=range_param,
        total_messages=len(messages),
        active_messages=active_messages,
        unread_count=unread_count,
        archived_count=archived_count,
        drafts_ready=drafts_ready,
        open_actions=open_actions,
        avg_response_time_label=_compute_avg_response_time(messages, account_emails),
        focus_window_label=_compute_focus_window(messages),
        priority_counts=priority_counts,
        priority_percentages=percentages,
        daily_volume=[
            DailyVolumePoint(day=d, count=bucket_counts[d]) for d in bucket_labels
        ],
        intent_breakdown=intent_breakdown,
        account_breakdown=[
            AccountVolumeItem(
                account_id=acc.id,
                email_address=acc.email_address,
                provider=acc.provider,
                message_count=account_counts.get(acc.id, 0),
            )
            for acc in accounts
        ],
    )


def _safe_attachment_size(att: object) -> int:
    """Safely coerce attachment size metadata to a non-negative byte integer."""
    if not isinstance(att, dict):
        return 0
    raw = att.get("size_bytes", 0)
    try:
        return max(0, int(raw or 0))
    except (TypeError, ValueError):
        return 0


def is_automated_sender(sender_email: str | None) -> bool:
    """Return True when sender matches common automated/no-reply patterns."""
    sender = (sender_email or "").lower()
    return any(
        tok in sender
        for tok in ("noreply", "no-reply", "updates@", "newsletter", "notifications")
    )


def build_greenmail_metrics(
    db: Session,
    user_id: str,
    account_id: Optional[str] = None,
) -> GreenMailResponse:
    """Compute real clutter, spam, cleanup progress, and large-attachment indicators."""
    now = datetime.now(timezone.utc)
    msg_query = (
        db.query(Message)
        .options(joinedload(Message.thread))
        .filter(
            Message.user_id == user_id,
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_sent.is_(False),
        )
    )
    if account_id:
        msg_query = msg_query.filter(Message.account_id == account_id)
    messages = msg_query.all()
    total = len(messages)
    archived_count = sum(1 for m in messages if m.is_archived)
    reviewed_count = sum(1 for m in messages if m.is_read or m.is_archived)
    cleanup_percent = round((reviewed_count / total) * 100) if total else 100

    newsletter_clutter_count = 0
    seen_sender_subject: set[tuple[str, str]] = set()
    duplicate_notifications_count = 0
    large_attachment_ids: list[str] = []
    spam_ids: list[str] = []

    for msg in messages:
        if msg.is_spam and not msg.is_archived:
            spam_ids.append(msg.id)

        analysis = parse_analysis(msg.ai_analysis)
        if not msg.is_archived and not msg.is_spam and analysis and (
            analysis.intent == "fyi_newsletter" or analysis.priority_level == "LOW"
        ):
            newsletter_clutter_count += 1

        subj_norm = (msg.thread.subject if msg.thread else "").lower().strip()
        key = ((msg.sender_email or "").lower().strip(), subj_norm)
        is_automated = is_automated_sender(msg.sender_email)
        if not msg.is_archived and not msg.is_spam:
            if key in seen_sender_subject or is_automated:
                duplicate_notifications_count += 1
            seen_sender_subject.add(key)

        attachments = msg.attachments or []
        if (
            not msg.is_archived
            and not msg.is_spam
            and any(_safe_attachment_size(a) >= LARGE_ATTACHMENT_BYTES for a in attachments)
        ):
            large_attachment_ids.append(msg.id)

    clutter_ratio = (newsletter_clutter_count / total) if total else 0.0
    habits_score = max(
        0,
        min(100, round((cleanup_percent * 0.65) + ((1.0 - clutter_ratio) * 35))),
    )

    return GreenMailResponse(
        generated_at=now,
        total_messages=total,
        archived_count=archived_count,
        cleanup_review_percent=cleanup_percent,
        duplicate_notifications_count=duplicate_notifications_count,
        newsletter_clutter_count=newsletter_clutter_count,
        large_attachments_count=len(large_attachment_ids),
        large_attachment_message_ids=large_attachment_ids,
        spam_count=len(spam_ids),
        spam_message_ids=spam_ids,
        green_habits_score=habits_score,
        disclaimer=(
            "Indicators are derived from inbox clutter and cleanup activity; "
            "no carbon savings are claimed."
        ),
    )


def build_calendar_events(
    db: Session,
    user_id: str,
    account_id: Optional[str] = None,
) -> list[CalendarEventOut]:
    """Derive upcoming meeting and deadline events from active messages."""
    msg_query = (
        db.query(Message)
        .options(joinedload(Message.thread))
        .filter(
            Message.user_id == user_id,
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_archived.is_(False),
            Message.is_spam.is_(False),
            or_(Message.snoozed_until.is_(None), Message.snoozed_until <= datetime.now(timezone.utc)),
        )
    )
    if account_id:
        msg_query = msg_query.filter(Message.account_id == account_id)
    messages = msg_query.order_by(Message.received_at.desc()).all()
    events: list[CalendarEventOut] = []
    for msg in messages:
        analysis = parse_analysis(msg.ai_analysis)
        if not analysis:
            continue
        if analysis.intent == "meeting":
            when_text = "Upcoming"
            due_iso = None
            for act in analysis.actions:
                if act.deadline_text and act.deadline_text.lower() != "none stated":
                    when_text = act.deadline_text
                    due_iso = act.due_date_iso
                    break
            events.append(
                CalendarEventOut(
                    id=f"cal_msg_{msg.id}",
                    source_type="meeting_email",
                    title=msg.thread.subject,
                    subtitle=f"{msg.sender_name} · Meeting",
                    when_text=when_text,
                    due_date_iso=due_iso,
                    thread_id=msg.thread_id,
                    priority_level=analysis.priority_level,
                )
            )
            continue

        for idx, act in enumerate(analysis.actions):
            if act.status in ("completed", "dismissed"):
                continue
            if act.deadline_text and act.deadline_text.lower() not in ("none stated", "none", ""):
                events.append(
                    CalendarEventOut(
                        id=f"cal_act_{msg.id}_{idx}",
                        source_type="action_deadline",
                        title=act.task,
                        subtitle=f"{msg.sender_name} · {msg.thread.subject}",
                        when_text=act.deadline_text,
                        due_date_iso=act.due_date_iso,
                        thread_id=msg.thread_id,
                        priority_level=analysis.priority_level,
                    )
                )
    return events
