"""Comprehensive unit tests for Priority Queue ranking, batch analysis ordering, and manual overrides."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import EmailAccount, Message, Thread, User
from app.schemas import EmailAnalysisLLMOutput, ScoreBreakdown
from app.services.auth_service import create_access_token, hash_password


@pytest.fixture()
def pq_client(monkeypatch):
    monkeypatch.setenv("TOKEN_ENCRYPTION_KEY", "a" * 32)
    from app.config import get_settings

    get_settings.cache_clear()
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = SessionLocal()

    def override_get_db():
        yield db

    app.dependency_overrides[get_db] = override_get_db
    try:
        yield db, TestClient(app)
    finally:
        app.dependency_overrides.clear()
        db.close()
        get_settings.cache_clear()


def _seed_user_and_account(db):
    user = User(
        id="usr_pq",
        email="pq@example.com",
        full_name="PQ Tester",
        password_hash=hash_password("secret123"),
        email_verified=True,
        auth_provider="local",
        is_demo=False,
    )
    acc = EmailAccount(
        id="acc_pq",
        user_id=user.id,
        provider="gmail",
        email_address="pq@example.com",
        display_name="PQ Primary",
        is_demo=False,
        is_primary=True,
    )
    db.add_all([user, acc])
    db.commit()
    token = create_access_token(user.id, user.email)
    return user, acc, {"Authorization": f"Bearer {token}"}


def _analysis(score: int, priority: str, intent: str = "question") -> dict:
    # Respect exact ScoreBreakdown caps: (25, 20, 15, 15, 15, 10) summing to score
    caps = (
        ("urgency", 25),
        ("importance", 20),
        ("sender_relevance", 15),
        ("action_required", 15),
        ("deadline_proximity", 15),
        ("thread_context", 10),
    )
    remaining = max(0, min(100, score))
    breakdown: dict[str, int] = {}
    for field, cap in caps:
        take = min(cap, remaining)
        breakdown[field] = take
        remaining -= take
    return {
        "summary_bullets": [f"Priority {priority}"],
        "intent": intent,
        "priority_level": priority,
        "total_score": score,
        "score_breakdown": breakdown,
        "why_it_matters": ["Important context"],
        "evidence_quotes": [],
        "actions": [],
        "requires_reply": False,
        "uncertainty_flag": None,
        "is_user_overridden": False,
        "user_feedback": None,
    }


def test_priority_queue_ordering_exclusions_and_filters(pq_client):
    db, client = pq_client
    user, acc, headers = _seed_user_and_account(db)
    now = datetime.now(timezone.utc)

    thr = Thread(id="thr_pq_1", user_id=user.id, subject="Queue Subject", updated_at=now)
    db.add(thr)
    db.add_all(
        [
            Message(
                id="m_low",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="News",
                sender_email="news@example.com",
                recipient_email=acc.email_address,
                body_text="Newsletter",
                received_at=now,
                ai_analysis=_analysis(24, "LOW", "fyi_newsletter"),
            ),
            Message(
                id="m_unanalyzed",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Fresh",
                sender_email="fresh@example.com",
                recipient_email=acc.email_address,
                body_text="New email not yet analyzed",
                received_at=now - timedelta(minutes=10),
                ai_analysis=None,
            ),
            Message(
                id="m_med",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Peer",
                sender_email="peer@example.com",
                recipient_email=acc.email_address,
                body_text="Question",
                received_at=now,
                ai_analysis=_analysis(48, "MEDIUM"),
            ),
            Message(
                id="m_high",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Boss",
                sender_email="boss@example.com",
                recipient_email=acc.email_address,
                body_text="Deliver today",
                received_at=now - timedelta(hours=1),
                ai_analysis=_analysis(72, "HIGH"),
            ),
            Message(
                id="m_crit_lowerscore",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Ops",
                sender_email="ops@example.com",
                recipient_email=acc.email_address,
                body_text="Escalation 1",
                received_at=now,
                ai_analysis=_analysis(88, "CRITICAL", "incident_escalation"),
            ),
            Message(
                id="m_crit_higherscore",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="CEO",
                sender_email="ceo@example.com",
                recipient_email=acc.email_address,
                body_text="Escalation 2",
                received_at=now - timedelta(hours=2),
                ai_analysis=_analysis(96, "CRITICAL", "incident_escalation"),
            ),
            # Items that MUST be excluded from Priority Queue (default primary inbox view)
            Message(
                id="m_excl_snoozed",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Later",
                sender_email="later@example.com",
                recipient_email=acc.email_address,
                body_text="Snoozed critical",
                received_at=now,
                snoozed_until=now + timedelta(hours=3),
                ai_analysis=_analysis(96, "CRITICAL"),
            ),
            Message(
                id="m_excl_bin",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Trash",
                sender_email="trash@example.com",
                recipient_email=acc.email_address,
                body_text="In Bin",
                received_at=now,
                is_deleted=True,
                ai_analysis=_analysis(96, "CRITICAL"),
            ),
            Message(
                id="m_excl_promo",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Store",
                sender_email="store@example.com",
                recipient_email=acc.email_address,
                body_text="Promo",
                received_at=now,
                gmail_category="promotions",
                ai_analysis=_analysis(90, "CRITICAL"),
            ),
            Message(
                id="m_excl_sent",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Me",
                sender_email=acc.email_address,
                recipient_email="other@example.com",
                body_text="Sent",
                received_at=now,
                is_sent=True,
                ai_analysis=_analysis(90, "CRITICAL"),
            ),
        ]
    )
    db.commit()

    ordered = client.get("/api/emails", params={"sort_by": "priority"}, headers=headers).json()
    assert [m["id"] for m in ordered] == [
        "m_crit_higherscore",
        "m_crit_lowerscore",
        "m_high",
        "m_med",
        "m_unanalyzed",  # Ranked above LOW so fresh unanalyzed items stay visible
        "m_low",
    ]

    crit_only = client.get(
        "/api/emails", params={"sort_by": "priority", "priority": "CRITICAL"}, headers=headers
    ).json()
    assert [m["id"] for m in crit_only] == ["m_crit_higherscore", "m_crit_lowerscore"]


def test_priority_override_edge_cases_unanalyzed_empty_body_and_band_recompute(pq_client):
    db, client = pq_client
    user, acc, headers = _seed_user_and_account(db)
    now = datetime.now(timezone.utc)

    thr = Thread(id="thr_ov", user_id=user.id, subject="Override Case", updated_at=now)
    db.add(thr)
    db.add_all(
        [
            Message(
                id="m_empty_unanalyzed",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Sender",
                sender_email="s@example.com",
                recipient_email=acc.email_address,
                body_text="   ",  # Whitespace-only body
                received_at=now - timedelta(hours=1),
                ai_analysis=None,
            ),
            Message(
                id="m_existing_low",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Sender 2",
                sender_email="s2@example.com",
                recipient_email=acc.email_address,
                body_text="Actually critical",
                received_at=now,
                ai_analysis=_analysis(24, "LOW"),
            ),
        ]
    )
    db.commit()

    # 1. Override unanalyzed + empty-body message to CRITICAL with no feedback
    res1 = client.patch(
        "/api/emails/m_empty_unanalyzed/priority",
        json={"priority_level": "CRITICAL"},
        headers=headers,
    )
    assert res1.status_code == 200
    d1 = res1.json()
    assert d1["priority_level"] == "CRITICAL"
    assert d1["total_score"] == 90
    assert d1["is_user_overridden"] is True
    assert d1["summary_bullets"] == ["Manual priority set."]
    breakdown = d1["score_breakdown"]
    assert sum(breakdown.values()) == 90

    # 2. Override LOW -> HIGH with feedback, then override again omitting feedback (should preserve it!)
    res2 = client.patch(
        "/api/emails/m_existing_low/priority",
        json={"priority_level": "HIGH", "user_feedback": "VIP launch blocker"},
        headers=headers,
    )
    assert res2.status_code == 200
    d2 = res2.json()
    assert d2["priority_level"] == "HIGH"
    assert d2["total_score"] == 75
    assert d2["user_feedback"] == "VIP launch blocker"

    res3 = client.patch(
        "/api/emails/m_existing_low/priority",
        json={"priority_level": "MEDIUM"},
        headers=headers,
    )
    assert res3.status_code == 200
    d3 = res3.json()
    assert d3["priority_level"] == "MEDIUM"
    assert d3["total_score"] == 50
    assert d3["user_feedback"] == "VIP launch blocker"

    # Priority queue reflects the newly overridden ordering (CRITICAL -> MEDIUM)
    q = client.get("/api/emails", params={"sort_by": "priority"}, headers=headers).json()
    assert [m["id"] for m in q] == ["m_empty_unanalyzed", "m_existing_low"]


def test_analyze_pending_prioritizes_primary_over_promotions_and_skips_sent(pq_client, monkeypatch):
    db, client = pq_client
    user, acc, headers = _seed_user_and_account(db)
    now = datetime.now(timezone.utc)

    thr = Thread(id="thr_batch", user_id=user.id, subject="Batch Ordering", updated_at=now)
    db.add(thr)
    db.add_all(
        [
            # Newer Sent + Promotion items MUST NOT crowd out Primary Inbox under limit=1
            Message(
                id="m_sent_newer",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Me",
                sender_email=acc.email_address,
                recipient_email="c@example.com",
                body_text="Sent",
                received_at=now,
                is_sent=True,
                ai_analysis=None,
            ),
            Message(
                id="m_promo_newer",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Store",
                sender_email="store@example.com",
                recipient_email=acc.email_address,
                body_text="Sale",
                received_at=now - timedelta(minutes=1),
                gmail_category="promotions",
                ai_analysis=None,
            ),
            Message(
                id="m_primary_older",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Client",
                sender_email="client@example.com",
                recipient_email=acc.email_address,
                body_text="Contract signoff needed",
                received_at=now - timedelta(hours=2),
                gmail_category="personal",
                ai_analysis=None,
            ),
        ]
    )
    db.commit()

    def ok_llm(_sys, _user_prompt, _schema):
        return EmailAnalysisLLMOutput(
            summary_bullets=["Client waiting on contract signoff"],
            intent="client_request",
            priority_level="HIGH",
            total_score=74,
            score_breakdown=ScoreBreakdown(
                urgency=18,
                importance=16,
                sender_relevance=12,
                action_required=12,
                deadline_proximity=10,
                thread_context=6,
            ),
            why_it_matters=["Contract blocker"],
            evidence_quotes=[],
            actions=[],
            requires_reply=True,
            uncertainty_flag=None,
        )

    monkeypatch.setattr("app.services.ai_service._invoke_llm", ok_llm)

    res = client.post(
        "/api/ai/analyze-pending",
        json={"account_id": acc.id, "limit": 1},
        headers=headers,
    )
    assert res.status_code == 200
    assert res.json()["message_ids"] == ["m_primary_older"]

    # With limit=5, promo can still be analyzed next, while Sent remains excluded
    res2 = client.post(
        "/api/ai/analyze-pending",
        json={"account_id": acc.id, "limit": 5},
        headers=headers,
    )
    assert res2.status_code == 200
    assert res2.json()["message_ids"] == ["m_promo_newer"]
