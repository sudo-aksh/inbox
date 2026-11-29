"""Per-user database-backed default workspace preferences helper."""

from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models import UserPreference

DEFAULT_WORKSPACE_SETTINGS = {
    "briefing_time": "08:00 AM",
    "start_page": "Overview",
    "timezone": "UTC",
    "priority_detection": True,
    "browser_notifications": True,
    "email_summary_notifications": False,
    "deadline_reminders": True,
    "quiet_hours_from": "07:00 PM",
    "quiet_hours_until": "07:00 AM",
    "prepare_ai_drafts": False,
    "default_tone": "Professional",
    "explain_ai_suggestions": True,
    "analysis_retention": "90 days",
    "anonymous_analytics": False,
}


def ensure_default_preferences(db: Session, user_id: str) -> UserPreference:
    """Return or initialize the UserPreference row for a specific user."""
    pref = (
        db.query(UserPreference)
        .filter(UserPreference.user_id == user_id)
        .first()
    )
    if pref is None:
        pref = UserPreference(
            id=f"pref_{user_id}",
            user_id=user_id,
            important_senders=[],
            important_topics=[],
            followup_stale_days=2,
            learn_from_feedback=True,
            ai_processing_enabled=True,
            daily_briefing_enabled=True,
            group_low_priority=True,
            theme="light",
            workspace_settings=dict(DEFAULT_WORKSPACE_SETTINGS),
            updated_at=datetime.now(timezone.utc),
        )
        db.add(pref)
        db.commit()
        db.refresh(pref)
    elif not pref.workspace_settings:
        pref.workspace_settings = dict(DEFAULT_WORKSPACE_SETTINGS)
        db.commit()
        db.refresh(pref)
    return pref
