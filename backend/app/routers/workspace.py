"""Multi-user Briefing, Analytics, GreenMail, Automation Studio, and Calendar routes."""

from datetime import datetime, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import AutomationRule, Message, User
from app.routers.users import get_current_user
from app.schemas import (
    AnalyticsResponse,
    AutomationRuleCreateRequest,
    AutomationRuleOut,
    AutomationRuleUpdateRequest,
    BriefingResponse,
    CalendarEventOut,
    GreenMailCleanupRequest,
    GreenMailCleanupResponse,
    GreenMailResponse,
)
from app.services.briefing_service import build_briefing, parse_analysis
from app.services.insights_service import (
    build_analytics,
    build_calendar_events,
    build_greenmail_metrics,
)

router = APIRouter(tags=["Briefing, Analytics, GreenMail & Automations"])


def _rule_to_out(rule: AutomationRule) -> AutomationRuleOut:
    return AutomationRuleOut(
        id=rule.id,
        name=rule.name,
        description=rule.description,
        trigger_type=rule.trigger_type,
        action_type=rule.action_type,
        is_enabled=rule.is_enabled,
        config=dict(rule.config or {}),
        created_at=rule.created_at,
        updated_at=rule.updated_at,
    )


@router.get("/briefing", response_model=BriefingResponse)
def get_daily_briefing(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> BriefingResponse:
    """Build the Daily AI Briefing from current_user's database records."""
    return build_briefing(db, user_id=current_user.id)


@router.get("/analytics", response_model=AnalyticsResponse)
def get_analytics(
    range: Literal["7d", "30d", "90d"] = Query(default="7d"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AnalyticsResponse:
    """Return PostgreSQL-backed inbox counts, priority mix, and period volume."""
    return build_analytics(db, user_id=current_user.id, range_param=range)


@router.get("/greenmail", response_model=GreenMailResponse)
def get_greenmail(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GreenMailResponse:
    """Return clutter, spam, cleanup progress, and large-attachment indicators."""
    return build_greenmail_metrics(db, user_id=current_user.id)


@router.post("/greenmail/cleanup", response_model=GreenMailCleanupResponse)
def run_greenmail_cleanup(
    payload: GreenMailCleanupRequest = GreenMailCleanupRequest(),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GreenMailCleanupResponse:
    """Archive low-priority, newsletter, or spam clutter messages with user approval."""
    active_messages = (
        db.query(Message)
        .filter(
            Message.user_id == current_user.id,
            Message.is_deleted.is_(False),
            Message.is_archived.is_(False),
        )
        .all()
    )
    archived_ids: list[str] = []
    for msg in active_messages:
        if payload.archive_spam and msg.is_spam:
            msg.is_archived = True
            archived_ids.append(msg.id)
            continue
        analysis = parse_analysis(msg.ai_analysis)
        if not analysis:
            continue
        is_newsletter = analysis.intent == "fyi_newsletter"
        is_low = analysis.priority_level == "LOW"
        if (payload.archive_newsletters and is_newsletter) or (
            payload.archive_low_priority and is_low
        ):
            msg.is_archived = True
            archived_ids.append(msg.id)

    if archived_ids:
        db.commit()

    return GreenMailCleanupResponse(
        status="cleaned",
        archived_count=len(archived_ids),
        message_ids=archived_ids,
    )


@router.get("/automations", response_model=list[AutomationRuleOut])
def list_automations(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[AutomationRuleOut]:
    """List user-controlled automation rules owned by current_user."""
    rules = (
        db.query(AutomationRule)
        .filter(AutomationRule.user_id == current_user.id)
        .order_by(AutomationRule.created_at.asc())
        .all()
    )
    return [_rule_to_out(r) for r in rules]


@router.post(
    "/automations",
    response_model=AutomationRuleOut,
    status_code=status.HTTP_201_CREATED,
)
def create_automation(
    payload: AutomationRuleCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AutomationRuleOut:
    """Create a new automation rule for current_user."""
    now = datetime.now(timezone.utc)
    rule = AutomationRule(
        id=f"aut_{uuid4().hex[:10]}",
        user_id=current_user.id,
        name=payload.name.strip(),
        description=payload.description.strip(),
        trigger_type=payload.trigger_type.strip(),
        action_type=payload.action_type.strip(),
        is_enabled=payload.is_enabled,
        config=payload.config,
        created_at=now,
        updated_at=now,
    )
    db.add(rule)
    db.commit()
    db.refresh(rule)
    return _rule_to_out(rule)


@router.patch("/automations/{rule_id}", response_model=AutomationRuleOut)
def update_automation(
    rule_id: str,
    payload: AutomationRuleUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AutomationRuleOut:
    """Toggle or update an automation rule owned by current_user."""
    rule = (
        db.query(AutomationRule)
        .filter(
            AutomationRule.id == rule_id,
            AutomationRule.user_id == current_user.id,
        )
        .first()
    )
    if not rule:
        raise HTTPException(status_code=404, detail="Automation rule not found")

    if payload.name is not None:
        rule.name = payload.name.strip()
    if payload.description is not None:
        rule.description = payload.description.strip()
    if payload.is_enabled is not None:
        rule.is_enabled = payload.is_enabled
    if payload.config is not None:
        rule.config = payload.config
    rule.updated_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(rule)
    return _rule_to_out(rule)


@router.delete("/automations/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_automation(
    rule_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Delete an automation rule owned by current_user."""
    rule = (
        db.query(AutomationRule)
        .filter(
            AutomationRule.id == rule_id,
            AutomationRule.user_id == current_user.id,
        )
        .first()
    )
    if not rule:
        raise HTTPException(status_code=404, detail="Automation rule not found")
    db.delete(rule)
    db.commit()


@router.get("/calendar-events", response_model=list[CalendarEventOut])
def get_calendar_events(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[CalendarEventOut]:
    """Return upcoming meeting emails and deadline items for current_user."""
    return build_calendar_events(db, user_id=current_user.id)
