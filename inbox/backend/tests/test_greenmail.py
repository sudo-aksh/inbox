"""Comprehensive unit tests for GreenMail metrics calculation and cleanup edge cases."""

from datetime import datetime, timezone

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import EmailAccount, Message, Thread, User
from app.services.auth_service import create_access_token, hash_password
from app.services.crypto import encrypt_token


@pytest.fixture()
def gm_client(monkeypatch):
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


def _analysis(intent: str, priority: str, score: int = 20) -> dict:
    # ScoreBreakdown enforces sum(6 factors) == total_score unless overridden
    breakdown = (
        {
            "urgency": 20,
            "importance": 20,
            "sender_relevance": 15,
            "action_required": 15,
            "deadline_proximity": 15,
            "thread_context": 10,
        }
        if score >= 85
        else {
            "urgency": 3,
            "importance": 3,
            "sender_relevance": 3,
            "action_required": 3,
            "deadline_proximity": 4,
            "thread_context": 4,
        }
    )
    return {
        "summary_bullets": ["Summary"],
        "intent": intent,
        "priority_level": priority,
        "total_score": score,
        "score_breakdown": breakdown,
        "why_it_matters": ["Context"],
        "evidence_quotes": [],
        "actions": [],
        "requires_reply": False,
        "uncertainty_flag": None,
        "is_user_overridden": False,
        "user_feedback": None,
    }


def _seed_user_and_account(db):
    user = User(
        id="usr_gm",
        email="green@example.com",
        full_name="Green Tester",
        password_hash=hash_password("secret123"),
        email_verified=True,
        auth_provider="local",
        is_demo=False,
    )
    acc = EmailAccount(
        id="acc_gm",
        user_id=user.id,
        provider="gmail",
        email_address="green@example.com",
        display_name="Green Primary",
        is_demo=False,
        is_primary=True,
        access_token_enc=encrypt_token("tok"),
        refresh_token_enc=encrypt_token("ref"),
    )
    db.add_all([user, acc])
    db.commit()
    token = create_access_token(user.id, user.email)
    return user, acc, {"Authorization": f"Bearer {token}"}


def test_greenmail_empty_inbox_edge_case(gm_client):
    db, client = gm_client
    _, _, headers = _seed_user_and_account(db)

    res = client.get("/api/greenmail", headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["total_messages"] == 0
    assert data["cleanup_review_percent"] == 100
    assert data["green_habits_score"] == 100
    assert data["spam_count"] == 0
    assert data["large_attachments_count"] == 0
    assert "no carbon savings are claimed" in data["disclaimer"].lower()


def test_greenmail_metrics_exclusions_malformed_attachments_and_duplicates(gm_client):
    db, client = gm_client
    user, acc, headers = _seed_user_and_account(db)
    now = datetime.now(timezone.utc)

    thr_dup = Thread(id="thr_dup", user_id=user.id, subject="Build Failed", updated_at=now)
    thr_sec = Thread(id="thr_sec", user_id=user.id, subject="Security Alert", updated_at=now)
    thr_big = Thread(id="thr_big", user_id=user.id, subject="Design Deck", updated_at=now)
    db.add_all([thr_dup, thr_sec, thr_big])

    db.add_all(
        [
            # Exclusions: Bin, Draft, Sent must not count anywhere
            Message(
                id="m_bin",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_dup.id,
                sender_name="NoReply",
                sender_email="noreply@ci.example",
                recipient_email=acc.email_address,
                body_text="Deleted",
                received_at=now,
                is_deleted=True,
                is_spam=True,
                attachments=[{"filename": "big.zip", "size_bytes": 900_000}],
            ),
            Message(
                id="m_draft",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_big.id,
                sender_name="Me",
                sender_email=acc.email_address,
                recipient_email="other@example.com",
                body_text="Draft",
                received_at=now,
                is_draft=True,
                attachments=[{"filename": "draft.pdf", "size_bytes": 800_000}],
            ),
            Message(
                id="m_sent",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_big.id,
                sender_name="Me",
                sender_email=acc.email_address,
                recipient_email="other@example.com",
                body_text="Sent reply",
                received_at=now,
                is_sent=True,
                is_read=True,
                is_archived=True,
            ),
            # Already archived duplicate should NOT inflate active duplicate count
            Message(
                id="m_archived_dup",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_dup.id,
                sender_name="Bot",
                sender_email="bot@example.com",
                recipient_email=acc.email_address,
                body_text="Old archived notice",
                received_at=now,
                is_archived=True,
                is_read=True,
            ),
            # Two active non-archived duplicates from same normal sender + subject -> 1 duplicate
            Message(
                id="m_dup_1",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_dup.id,
                sender_name="Bot",
                sender_email="bot@example.com",
                recipient_email=acc.email_address,
                body_text="Notice 1",
                received_at=now,
                is_read=False,
            ),
            Message(
                id="m_dup_2",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_dup.id,
                sender_name="Bot",
                sender_email="bot@example.com",
                recipient_email=acc.email_address,
                body_text="Notice 2",
                received_at=now,
                is_read=False,
            ),
            # CRITICAL noreply alert should count as automated indicator but never be archived if high priority
            Message(
                id="m_crit_noreply",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_sec.id,
                sender_name="Security",
                sender_email="noreply@auth.example",
                recipient_email=acc.email_address,
                body_text="Suspicious login",
                received_at=now,
                is_read=False,
                ai_analysis=_analysis("incident_escalation", "CRITICAL", 95),
            ),
            # Malformed attachment entries alongside valid 600KB attachment
            Message(
                id="m_malformed_att",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_big.id,
                sender_name="Designer",
                sender_email="designer@example.com",
                recipient_email=acc.email_address,
                body_text="Latest slides",
                received_at=now,
                is_read=True,
                attachments=[
                    {"filename": "empty.txt", "size_bytes": None},
                    {"filename": "weird.txt", "size_bytes": "NaN"},
                    {"filename": "deck.pdf", "size_bytes": 600_000},
                ],
            ),
        ]
    )
    db.commit()

    res = client.get("/api/greenmail", headers=headers)
    assert res.status_code == 200
    gm = res.json()
    # Excludes m_bin, m_draft, m_sent -> 5 remaining (1 archived + 4 active)
    assert gm["total_messages"] == 5
    assert gm["archived_count"] == 1
    assert gm["duplicate_notifications_count"] == 2  # m_dup_2 + m_crit_noreply
    assert gm["large_attachments_count"] == 1
    assert gm["large_attachment_message_ids"] == ["m_malformed_att"]
    assert 0 <= gm["green_habits_score"] <= 100


def test_greenmail_cleanup_edge_cases_and_provider_resilience(gm_client, monkeypatch):
    db, client = gm_client
    user, acc, headers = _seed_user_and_account(db)
    now = datetime.now(timezone.utc)

    thr_p = Thread(id="thr_promo", user_id=user.id, subject="Weekend Sale", updated_at=now)
    thr_c = Thread(id="thr_crit", user_id=user.id, subject="Urgent Reset", updated_at=now)
    thr_d = Thread(id="thr_d", user_id=user.id, subject="Daily Update", updated_at=now)
    db.add_all([thr_p, thr_c, thr_d])

    db.add_all(
        [
            Message(
                id="m_promo_unanalyzed",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_p.id,
                sender_name="Shop",
                sender_email="offers@shop.example",
                recipient_email=acc.email_address,
                body_text="Sale",
                received_at=now,
                gmail_category="promotions",
            ),
            Message(
                id="m_noreply_critical",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_c.id,
                sender_name="Auth",
                sender_email="noreply@bank.example",
                recipient_email=acc.email_address,
                body_text="CRITICAL alert",
                received_at=now,
                ai_analysis=_analysis("incident_escalation", "CRITICAL", 95),
            ),
            # Unanalyzed unique noreply notice should NOT be auto-archived
            Message(
                id="m_noreply_unanalyzed",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_d.id,
                sender_name="CI Bot",
                sender_email="noreply@ci.example",
                recipient_email=acc.email_address,
                body_text="Build ok",
                received_at=now,
            ),
            # Duplicate unanalyzed notice SHOULD be archived by archive_low_priority
            Message(
                id="m_noreply_duplicate",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_d.id,
                sender_name="CI Bot",
                sender_email="noreply@ci.example",
                recipient_email=acc.email_address,
                body_text="Build ok again",
                received_at=now,
            ),
            Message(
                id="m_spam_active",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_p.id,
                sender_name="Spam",
                sender_email="spam@bad.example",
                recipient_email=acc.email_address,
                body_text="Win prize",
                received_at=now,
                is_spam=True,
            ),
            Message(
                id="m_draft_never_archive",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_d.id,
                sender_name="Me",
                sender_email=acc.email_address,
                recipient_email="team@example.com",
                body_text="Draft",
                received_at=now,
                is_draft=True,
                gmail_category="promotions",
            ),
        ]
    )
    db.commit()

    # Simulate provider push failing so we verify cleanup commit is NOT rolled back
    def broken_sync(*args, **kwargs):
        raise RuntimeError("Upstream Gmail 503")

    monkeypatch.setattr("app.routers.workspace.sync_message_status_to_provider", broken_sync)

    # 1. All toggles off -> archives nothing
    res_none = client.post(
        "/api/greenmail/cleanup",
        json={"archive_newsletters": False, "archive_low_priority": False, "archive_spam": False},
        headers=headers,
    )
    assert res_none.status_code == 200
    assert res_none.json()["archived_count"] == 0

    # 2. All toggles on -> archives promotions, duplicate unanalyzed notice, and spam;
    # spares CRITICAL noreply, unique unanalyzed noreply alert, and Draft!
    res_all = client.post(
        "/api/greenmail/cleanup",
        json={"archive_newsletters": True, "archive_low_priority": True, "archive_spam": True},
        headers=headers,
    )
    assert res_all.status_code == 200
    archived = set(res_all.json()["message_ids"])
    assert archived == {"m_promo_unanalyzed", "m_noreply_duplicate", "m_spam_active"}

    gm_after = client.get("/api/greenmail", headers=headers).json()
    assert gm_after["spam_count"] == 0
    assert gm_after["duplicate_notifications_count"] == 2  # m_noreply_critical + m_noreply_unanalyzed
