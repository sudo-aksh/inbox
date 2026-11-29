"""Tests for the 6-factor 100-point AI scoring pipeline, thread context, and fallback retry behavior."""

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
from app.services.ai_service import FALLBACK_UNAVAILABLE_REASON
from app.services.auth_service import create_access_token, hash_password


@pytest.fixture()
def ai_test_db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def test_ai_pipeline_passes_thread_context_enforces_weights_and_retries_fallback(ai_test_db, monkeypatch):
    user = User(
        id="usr_ai_1",
        email="alex@example.com",
        full_name="Alex Rivera",
        password_hash=hash_password("secret123"),
        email_verified=True,
        auth_provider="google",
        is_demo=False,
    )
    acc = EmailAccount(
        id="acc_ai_1",
        user_id=user.id,
        provider="gmail",
        email_address="alex@example.com",
        display_name="Alex",
        is_demo=False,
        is_primary=True,
    )
    t0 = datetime.now(timezone.utc) - timedelta(hours=3)
    t1 = datetime.now(timezone.utc) - timedelta(hours=1)
    thr = Thread(id="thr_ai_1", user_id=user.id, subject="Production Outage Follow-up", updated_at=t1)
    m_prior = Message(
        id="msg_prior",
        user_id=user.id,
        account_id=acc.id,
        thread_id=thr.id,
        sender_name="Alex Rivera",
        sender_email="alex@example.com",
        recipient_email="ops@example.com",
        body_text="Can you confirm ETA for the database failover?",
        received_at=t0,
        is_read=True,
        is_archived=False,
        is_deleted=False,
        is_spam=False,
    )
    m_latest = Message(
        id="msg_latest",
        user_id=user.id,
        account_id=acc.id,
        thread_id=thr.id,
        sender_name="Ops Lead",
        sender_email="ops@example.com",
        recipient_email="alex@example.com",
        body_text="Still blocked on approval before 5 PM today.",
        received_at=t1,
        is_read=False,
        is_archived=False,
        is_deleted=False,
        is_spam=False,
    )
    ai_test_db.add_all([user, acc, thr, m_prior, m_latest])
    ai_test_db.commit()

    def override_db():
        yield ai_test_db

    app.dependency_overrides[get_db] = override_db
    try:
        client = TestClient(app)
        token = create_access_token(user.id, user.email)
        headers = {"Authorization": f"Bearer {token}"}

        # 1. Save VIP senders & topics via PATCH /api/preferences
        pref_res = client.patch(
            "/api/preferences",
            json={
                "important_senders": ["ops@example.com"],
                "important_topics": ["database failover"],
            },
            headers=headers,
        )
        assert pref_res.status_code == 200
        assert pref_res.json()["important_senders"] == ["ops@example.com"]
        assert pref_res.json()["important_topics"] == ["database failover"]

        # 2. Simulate transient LLM failure on analyze_email: returns fallback WITHOUT caching it in DB
        def fail_invoke(*_args, **_kwargs):
            raise RuntimeError("Transient 503 timeout")

        monkeypatch.setattr("app.services.ai_service._invoke_llm", fail_invoke)

        fb_res = client.post("/api/ai/analyze/msg_latest", headers=headers)
        assert fb_res.status_code == 200
        assert fb_res.json()["uncertainty_flag"] == FALLBACK_UNAVAILABLE_REASON

        ai_test_db.refresh(m_latest)
        assert m_latest.ai_analysis is None  # Not permanently cached!

        # 3. LLM recovers: batch analyze-pending picks up m_latest, passes prior thread context & VIP prefs,
        #    and Pydantic enforces total_score = sum(breakdown) and priority_level from 85+ threshold.
        captured_prompts: list[str] = []

        def ok_invoke(_sys, user_prompt, _schema):
            captured_prompts.append(user_prompt)
            return EmailAnalysisLLMOutput(
                summary_bullets=["Failover still blocked on approval before 5 PM."],
                intent="incident_escalation",
                priority_level="LOW",  # Deliberately wrong from LLM to verify backend overrides to CRITICAL
                total_score=10,        # Deliberately wrong from LLM to verify backend recomputes to 88
                score_breakdown=ScoreBreakdown(
                    urgency=22,             # /25
                    importance=18,          # /20
                    sender_relevance=14,    # /15
                    action_required=13,     # /15
                    deadline_proximity=13,  # /15
                    thread_context=8,       # /10
                ),
                why_it_matters=["Blocks production failover"],
                evidence_quotes=["Still blocked on approval before 5 PM today."],
                actions=[],
                requires_reply=True,
                uncertainty_flag=None,
            )

        monkeypatch.setattr("app.services.ai_service._invoke_llm", ok_invoke)

        batch_res = client.post(
            "/api/ai/analyze-pending",
            json={"account_id": acc.id, "limit": 10},
            headers=headers,
        )
        assert batch_res.status_code == 200
        data = batch_res.json()
        assert "msg_latest" in data["message_ids"]
        latest_res = data["results"]["msg_latest"]
        assert latest_res["total_score"] == 88
        assert latest_res["priority_level"] == "CRITICAL"

        # Verify thread context and VIP preferences were included in prompt
        latest_prompt = [p for p in captured_prompts if "Still blocked on approval" in p][0]
        assert "Prior Thread Messages (for thread_context scoring):" in latest_prompt
        assert "Can you confirm ETA for the database failover?" in latest_prompt
        assert "User Priority Senders: ops@example.com" in latest_prompt
        assert "User Priority Topics: database failover" in latest_prompt

        # 4. Cached old fallback row in DB is also automatically retried on GET/POST analyze
        m_prior.ai_analysis = {
            **latest_res,
            "total_score": 50,
            "priority_level": "MEDIUM",
            "uncertainty_flag": FALLBACK_UNAVAILABLE_REASON,
            "is_user_overridden": False,
        }
        ai_test_db.commit()

        retry_res = client.post("/api/ai/analyze/msg_prior", headers=headers)
        assert retry_res.status_code == 200
        assert retry_res.json()["total_score"] == 88
        assert retry_res.json()["priority_level"] == "CRITICAL"
    finally:
        app.dependency_overrides.clear()
