"""Unit tests for Gmail provider plugin two-way sync, deletion reconciliation, and account filtering."""

import base64
from datetime import datetime, timezone
import hashlib

from fastapi.testclient import TestClient
import httpx
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import EmailAccount, Message, Thread, User
from app.services.auth_service import create_access_token, hash_password
from app.services.crypto import encrypt_token
from app.services.oauth_service import sync_account_messages


@pytest.fixture()
def test_db(monkeypatch):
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
    try:
        yield db
    finally:
        db.close()
        get_settings.cache_clear()


def _b64(text: str) -> str:
    return base64.urlsafe_b64encode(text.encode("utf-8")).decode("ascii").rstrip("=")


def test_gmail_sync_reconciles_deleted_archived_spam_and_restored(test_db, monkeypatch):
    user = User(
        id="usr_1",
        email="alex@example.com",
        full_name="Alex Rivera",
        password_hash=hash_password("secret123"),
        email_verified=True,
        auth_provider="google",
        is_demo=False,
    )
    acc = EmailAccount(
        id="acc_gmail_1",
        user_id=user.id,
        provider="gmail",
        email_address="alex@example.com",
        display_name="Alex",
        is_demo=False,
        is_primary=True,
        access_token_enc=encrypt_token("fake-access-token"),
        refresh_token_enc=encrypt_token("fake-refresh-token"),
    )
    test_db.add_all([user, acc])

    user_tag = hashlib.sha1(user.id.encode("utf-8")).hexdigest()[:8]
    now = datetime.now(timezone.utc)

    # Seed pre-existing messages in DB:
    # 1. m_keep: still in INBOX, unread on Gmail
    # 2. m_archived: removed from INBOX on Gmail (archived)
    # 3. m_purged: permanently deleted on Gmail (missing from all Gmail lists)
    # 4. m_trashed: moved to TRASH on Gmail
    # 5. m_restored: was marked deleted locally, now back in INBOX on Gmail
    # 6. m_non_gmail: stale non-Gmail row on Gmail account
    thr = Thread(id="thr_1", user_id=user.id, subject="Existing", updated_at=now)
    test_db.add(thr)
    for raw_id, is_del, is_arch, is_read in [
        (f"gmail_{user_tag}_m_keep", False, False, True),
        (f"gmail_{user_tag}_m_archived", False, False, True),
        (f"gmail_{user_tag}_m_purged", False, False, True),
        (f"gmail_{user_tag}_m_trashed", False, False, True),
        (f"gmail_{user_tag}_m_restored", True, False, False),
        ("msg_stale_local", False, False, False),
    ]:
        test_db.add(
            Message(
                id=raw_id,
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr.id,
                sender_name="Sender",
                sender_email="sender@example.com",
                recipient_email=acc.email_address,
                body_text="Hello",
                received_at=now,
                is_read=is_read,
                is_archived=is_arch,
                is_deleted=is_del,
                is_spam=False,
                attachments=[],
            )
        )
    test_db.commit()

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/messages"):
            labels = request.url.params.get_list("labelIds")
            if labels == ["DRAFT"]:
                return httpx.Response(200, json={"messages": [{"id": "m_draft"}]})
            if labels == ["SPAM"]:
                return httpx.Response(200, json={"messages": [{"id": "m_spam_new"}]})
            if labels == ["STARRED"]:
                return httpx.Response(200, json={"messages": [{"id": "m_keep"}]})
            if labels == ["SENT"]:
                return httpx.Response(200, json={"messages": [{"id": "m_sent_new"}]})
            if labels == ["CATEGORY_PERSONAL"]:
                return httpx.Response(
                    200,
                    json={"messages": [{"id": "m_keep"}, {"id": "m_restored"}, {"id": "m_new_inbox"}]},
                )
            if labels in (["CATEGORY_PROMOTIONS"], ["CATEGORY_SOCIAL"], ["CATEGORY_UPDATES"], ["CATEGORY_FORUMS"]):
                return httpx.Response(200, json={"messages": []})
            if labels == ["INBOX"]:
                return httpx.Response(
                    200,
                    json={
                        "messages": [
                            {"id": "m_keep"},
                            {"id": "m_restored"},
                            {"id": "m_new_inbox"},
                        ]
                    },
                )
            if labels == ["UNREAD"]:
                return httpx.Response(
                    200, json={"messages": [{"id": "m_keep"}, {"id": "m_new_inbox"}]}
                )
            if labels == ["TRASH"]:
                return httpx.Response(200, json={"messages": [{"id": "m_trashed"}]})
            # All non-spam, non-trash messages
            return httpx.Response(
                200,
                json={
                    "messages": [
                        {"id": "m_keep"},
                        {"id": "m_archived"},
                        {"id": "m_restored"},
                        {"id": "m_new_inbox"},
                        {"id": "m_draft"},
                        {"id": "m_sent_new"},
                    ]
                },
            )

        gid = path.rsplit("/", 1)[-1]
        if gid == "m_new_inbox":
            return httpx.Response(
                200,
                json={
                    "id": "m_new_inbox",
                    "threadId": "t_new",
                    "labelIds": ["INBOX", "UNREAD", "CATEGORY_PERSONAL"],
                    "payload": {
                        "headers": [
                            {"name": "Subject", "value": "Fresh Gmail"},
                            {"name": "From", "value": "Boss <boss@example.com>"},
                            {"name": "To", "value": "alex@example.com"},
                            {"name": "Date", "value": "Sun, 29 Nov 2026 09:00:00 +0000"},
                        ],
                        "mimeType": "text/plain",
                        "body": {"data": _b64("Please review today")},
                    },
                },
            )
        if gid == "m_draft":
            return httpx.Response(
                200,
                json={
                    "id": "m_draft",
                    "threadId": "t_draft",
                    "labelIds": ["DRAFT"],
                    "payload": {
                        "headers": [
                            {"name": "Subject", "value": "Draft Note"},
                            {"name": "From", "value": "Alex <alex@example.com>"},
                            {"name": "To", "value": "partner@example.com"},
                            {"name": "Date", "value": "Sun, 29 Nov 2026 08:30:00 +0000"},
                        ],
                        "mimeType": "text/plain",
                        "body": {"data": _b64("Work in progress")},
                    },
                },
            )
        if gid == "m_sent_new":
            return httpx.Response(
                200,
                json={
                    "id": "m_sent_new",
                    "threadId": "t_sent",
                    "labelIds": ["SENT"],
                    "payload": {
                        "headers": [
                            {"name": "Subject", "value": "Sent Reply"},
                            {"name": "From", "value": "Alex <alex@example.com>"},
                            {"name": "To", "value": "client@example.com"},
                            {"name": "Date", "value": "Sun, 29 Nov 2026 08:45:00 +0000"},
                        ],
                        "mimeType": "text/plain",
                        "body": {"data": _b64("Already handled")},
                    },
                },
            )
        if gid == "m_spam_new":
            return httpx.Response(
                200,
                json={
                    "id": "m_spam_new",
                    "threadId": "t_spam",
                    "labelIds": ["SPAM"],
                    "payload": {
                        "headers": [
                            {"name": "Subject", "value": "Win a prize"},
                            {"name": "From", "value": "Promo <promo@spam.example>"},
                            {"name": "To", "value": "alex@example.com"},
                            {"name": "Date", "value": "Sun, 29 Nov 2026 08:00:00 +0000"},
                        ],
                        "mimeType": "text/plain",
                        "body": {"data": _b64("Click now")},
                    },
                },
            )
        return httpx.Response(404, json={})

    transport = httpx.MockTransport(handler)
    orig_client = httpx.Client

    def mock_client(*args, **kwargs):
        kwargs["transport"] = transport
        return orig_client(*args, **kwargs)

    monkeypatch.setattr("app.services.providers.gmail.httpx.Client", mock_client)

    # Even with limit=25 (like 60s background sync), deletions and label updates reconcile!
    synced = sync_account_messages(test_db, acc, limit=25)
    assert synced == 4

    by_id = {m.id: m for m in test_db.query(Message).all()}
    assert by_id[f"gmail_{user_tag}_m_keep"].is_deleted is False
    assert by_id[f"gmail_{user_tag}_m_keep"].is_read is False
    assert by_id[f"gmail_{user_tag}_m_keep"].is_starred is True
    assert by_id[f"gmail_{user_tag}_m_keep"].gmail_category == "personal"
    assert by_id[f"gmail_{user_tag}_m_archived"].is_archived is True
    assert f"gmail_{user_tag}_m_purged" not in by_id
    assert by_id[f"gmail_{user_tag}_m_trashed"].is_deleted is True
    assert by_id[f"gmail_{user_tag}_m_restored"].is_deleted is False
    assert "msg_stale_local" not in by_id
    assert by_id[f"gmail_{user_tag}_m_draft"].is_draft is True
    assert by_id[f"gmail_{user_tag}_m_sent_new"].is_sent is True
    assert by_id[f"gmail_{user_tag}_m_spam_new"].is_spam is True
    assert by_id[f"gmail_{user_tag}_m_spam_new"].is_archived is False


def test_account_filtered_analytics_greenmail_and_spam_listing(test_db):
    user = User(
        id="usr_2",
        email="sam@example.com",
        full_name="Sam Lee",
        password_hash=hash_password("secret123"),
        email_verified=True,
        auth_provider="google",
        is_demo=False,
    )
    acc1 = EmailAccount(
        id="acc_1",
        user_id=user.id,
        provider="gmail",
        email_address="sam@example.com",
        display_name="Work",
        is_demo=False,
        is_primary=True,
    )
    acc2 = EmailAccount(
        id="acc_2",
        user_id=user.id,
        provider="gmail",
        email_address="sam.personal@example.com",
        display_name="Personal",
        is_demo=False,
        is_primary=False,
    )
    thr = Thread(id="thr_2", user_id=user.id, subject="S", updated_at=datetime.now(timezone.utc))
    now = datetime.now(timezone.utc)
    m1 = Message(
        id="m1",
        user_id=user.id,
        account_id=acc1.id,
        thread_id=thr.id,
        sender_name="A",
        sender_email="a@example.com",
        recipient_email=acc1.email_address,
        body_text="hi",
        received_at=now,
        is_spam=True,
        is_archived=False,
        is_deleted=False,
    )
    m2 = Message(
        id="m2",
        user_id=user.id,
        account_id=acc2.id,
        thread_id=thr.id,
        sender_name="B",
        sender_email="b@example.com",
        recipient_email=acc2.email_address,
        body_text="hello",
        received_at=now,
        is_spam=False,
        is_archived=False,
        is_deleted=False,
    )
    test_db.add_all([user, acc1, acc2, thr, m1, m2])
    test_db.commit()

    def override_db():
        yield test_db

    app.dependency_overrides[get_db] = override_db
    try:
        client = TestClient(app)
        token = create_access_token(user.id, user.email)
        headers = {"Authorization": f"Bearer {token}"}

        gm_acc1 = client.get("/api/greenmail?account_id=acc_1", headers=headers).json()
        assert gm_acc1["total_messages"] == 1
        assert gm_acc1["spam_count"] == 1
        assert gm_acc1["spam_message_ids"] == ["m1"]

        gm_acc2 = client.get("/api/greenmail?account_id=acc_2", headers=headers).json()
        assert gm_acc2["total_messages"] == 1
        assert gm_acc2["spam_count"] == 0

        an_acc2 = client.get("/api/analytics?range=7d&account_id=acc_2", headers=headers).json()
        assert an_acc2["total_messages"] == 1
        assert len(an_acc2["account_breakdown"]) == 1

        spam_list = client.get("/api/emails?is_spam=true&account_id=acc_1", headers=headers).json()
        assert [item["id"] for item in spam_list] == ["m1"]
    finally:
        app.dependency_overrides.clear()


def test_gmail_two_way_actions_send_greenmail_cleanup_and_priority_sort(test_db, monkeypatch):
    import json

    user = User(
        id="usr_3",
        email="jordan@example.com",
        full_name="Jordan Fox",
        password_hash=hash_password("secret123"),
        email_verified=True,
        auth_provider="google",
        is_demo=False,
    )
    acc1 = EmailAccount(
        id="acc_g1",
        user_id=user.id,
        provider="gmail",
        email_address="jordan@example.com",
        display_name="Jordan Primary",
        is_demo=False,
        is_primary=True,
        access_token_enc=encrypt_token("fake-access"),
        refresh_token_enc=encrypt_token("fake-refresh"),
    )
    acc2 = EmailAccount(
        id="acc_g2",
        user_id=user.id,
        provider="gmail",
        email_address="jordan.alt@example.com",
        display_name="Jordan Alt",
        is_demo=False,
        is_primary=False,
        access_token_enc=encrypt_token("fake-access-2"),
        refresh_token_enc=encrypt_token("fake-refresh-2"),
    )
    test_db.add_all([user, acc1, acc2])

    user_tag = hashlib.sha1(user.id.encode("utf-8")).hexdigest()[:8]
    now = datetime.now(timezone.utc)
    thr1 = Thread(id=f"gmail_thr_{user_tag}_t1", user_id=user.id, subject="Newsletter", updated_at=now)
    thr2 = Thread(id=f"gmail_thr_{user_tag}_t2", user_id=user.id, subject="New Unanalyzed", updated_at=now)
    test_db.add_all([thr1, thr2])

    low_analysis = {
        "summary_bullets": ["Monthly newsletter"],
        "intent": "fyi_newsletter",
        "priority_level": "LOW",
        "total_score": 20,
        "score_breakdown": {
            "urgency": 4,
            "importance": 4,
            "sender_relevance": 4,
            "action_required": 3,
            "deadline_proximity": 3,
            "thread_context": 2,
        },
        "why_it_matters": ["Routine newsletter"],
        "evidence_quotes": [],
        "actions": [
            {
                "task": "Read digest",
                "due_date_iso": None,
                "deadline_text": "Friday",
                "is_assigned_to_user": True,
                "confidence": "medium",
                "status": "to_do",
            }
        ],
        "requires_reply": False,
        "uncertainty_flag": None,
        "is_user_overridden": False,
        "user_feedback": None,
    }

    m_old_low = Message(
        id=f"gmail_{user_tag}_g_old",
        user_id=user.id,
        account_id=acc1.id,
        thread_id=thr1.id,
        sender_name="Digest",
        sender_email="digest@news.example",
        recipient_email=acc1.email_address,
        body_text="Newsletter content",
        received_at=now,
        is_read=False,
        is_archived=False,
        is_deleted=False,
        is_spam=False,
        ai_analysis=low_analysis,
    )
    m_new_unanalyzed = Message(
        id=f"gmail_{user_tag}_g_new",
        user_id=user.id,
        account_id=acc1.id,
        thread_id=thr2.id,
        sender_name="Client",
        sender_email="client@example.com",
        recipient_email=acc1.email_address,
        body_text="Urgent question",
        received_at=now,
        is_read=False,
        is_archived=False,
        is_deleted=False,
        is_spam=False,
        ai_analysis=None,
    )
    m_acc2 = Message(
        id=f"gmail_{user_tag}_g_acc2",
        user_id=user.id,
        account_id=acc2.id,
        thread_id=thr1.id,
        sender_name="Other",
        sender_email="other@example.com",
        recipient_email=acc2.email_address,
        body_text="Acc 2 msg",
        received_at=now,
        is_read=False,
        is_archived=False,
        is_deleted=False,
        is_spam=False,
        ai_analysis=low_analysis,
    )
    test_db.add_all([m_old_low, m_new_unanalyzed, m_acc2])
    test_db.commit()

    recorded_calls: list[tuple[str, str, dict | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8")) if request.content else None
        recorded_calls.append((request.method, request.url.path, body))
        if request.url.path.endswith("/messages/send"):
            return httpx.Response(200, json={"id": "sent_provider_999"})
        return httpx.Response(200, json={"id": "ok"})

    transport = httpx.MockTransport(handler)
    orig_client = httpx.Client

    def mock_client(*args, **kwargs):
        kwargs["transport"] = transport
        return orig_client(*args, **kwargs)

    monkeypatch.setattr("app.services.providers.gmail.httpx.Client", mock_client)

    def override_db():
        yield test_db

    app.dependency_overrides[get_db] = override_db
    try:
        client = TestClient(app)
        token = create_access_token(user.id, user.email)
        headers = {"Authorization": f"Bearer {token}"}

        # Unanalyzed new mail ranks above old LOW-priority mail when sorting by priority
        priority_list = client.get("/api/emails?account_id=acc_g1&sort_by=priority", headers=headers).json()
        assert [item["id"] for item in priority_list] == [
            f"gmail_{user_tag}_g_new",
            f"gmail_{user_tag}_g_old",
        ]

        # Account-filtered actions & calendar events
        actions_g2 = client.get("/api/actions?account_id=acc_g2", headers=headers).json()
        assert len(actions_g2) == 1
        assert actions_g2[0]["message_id"] == f"gmail_{user_tag}_g_acc2"

        cal_g2 = client.get("/api/calendar-events?account_id=acc_g2", headers=headers).json()
        assert len(cal_g2) == 1

        # Two-way status push (mark read + spam, then trash)
        status_res = client.patch(
            f"/api/emails/gmail_{user_tag}_g_new/status",
            json={"is_read": True, "is_spam": True},
            headers=headers,
        )
        assert status_res.status_code == 200
        assert status_res.json()["provider_synced"] is True
        assert status_res.json()["is_spam"] is True

        # GreenMail cleanup scoped to acc_g1 archives m_old_low and pushes INBOX removal to Gmail
        cleanup_res = client.post(
            "/api/greenmail/cleanup",
            json={
                "account_id": "acc_g1",
                "archive_newsletters": True,
                "archive_low_priority": False,
                "archive_spam": False,
            },
            headers=headers,
        )
        assert cleanup_res.status_code == 200
        assert cleanup_res.json()["archived_count"] == 1
        assert cleanup_res.json()["message_ids"] == [f"gmail_{user_tag}_g_old"]
        # acc_g2 newsletter was not touched
        test_db.refresh(m_acc2)
        assert m_acc2.is_archived is False

        # Send via Gmail plugin records provider ID so next sync won't duplicate
        send_res = client.post(
            "/api/emails/send",
            json={
                "account_id": "acc_g1",
                "thread_id": thr2.id,
                "recipient_email": "client@example.com",
                "subject": "Re: New Unanalyzed",
                "body_text": "Got it, thanks!",
            },
            headers=headers,
        )
        assert send_res.status_code == 201
        assert send_res.json()["delivery_mode"] == "live_oauth"
        assert send_res.json()["message"]["id"] == f"gmail_{user_tag}_sent_provider_999"

        assert any(path.endswith("/g_old/modify") and body == {"addLabelIds": [], "removeLabelIds": ["INBOX"]} for _, path, body in recorded_calls)
        assert any(path.endswith("/messages/send") for _, path, _ in recorded_calls)
    finally:
        app.dependency_overrides.clear()


def test_outlook_plugin_sync_and_full_scan_deletion(test_db, monkeypatch):
    user = User(
        id="usr_4",
        email="pat@example.com",
        full_name="Pat Cole",
        password_hash=hash_password("secret123"),
        email_verified=True,
        auth_provider="google",
        is_demo=False,
    )
    acc = EmailAccount(
        id="acc_outlook_1",
        user_id=user.id,
        provider="outlook",
        email_address="pat@example.com",
        display_name="Pat Outlook",
        is_demo=False,
        is_primary=True,
        access_token_enc=encrypt_token("fake-outlook"),
        refresh_token_enc=encrypt_token("fake-outlook-refresh"),
    )
    user_tag = hashlib.sha1(user.id.encode("utf-8")).hexdigest()[:8]
    now = datetime.now(timezone.utc)
    thr = Thread(id="outlook_thr_old", user_id=user.id, subject="Old", updated_at=now)
    stale_msg = Message(
        id=f"outlook_{user_tag}_deleted_on_server",
        user_id=user.id,
        account_id=acc.id,
        thread_id=thr.id,
        sender_name="Old",
        sender_email="old@example.com",
        recipient_email=acc.email_address,
        body_text="Gone",
        received_at=now,
        is_read=False,
        is_archived=False,
        is_deleted=False,
        is_spam=False,
    )
    test_db.add_all([user, acc, thr, stale_msg])
    test_db.commit()

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "value": [
                    {
                        "id": "live_item_1",
                        "conversationId": "conv_1",
                        "subject": "Outlook Live",
                        "from": {"emailAddress": {"name": "Taylor", "address": "taylor@example.com"}},
                        "receivedDateTime": "2026-11-29T08:30:00Z",
                        "isRead": False,
                        "body": {"content": "<p>Hello from Outlook</p>"},
                    }
                ]
            },
        )

    transport = httpx.MockTransport(handler)
    orig_client = httpx.Client

    def mock_client(*args, **kwargs):
        kwargs["transport"] = transport
        return orig_client(*args, **kwargs)

    monkeypatch.setattr("app.services.providers.outlook.httpx.Client", mock_client)

    synced = sync_account_messages(test_db, acc, limit=None)
    assert synced == 1

    by_id = {m.id: m for m in test_db.query(Message).all()}
    assert f"outlook_{user_tag}_deleted_on_server" not in by_id
    assert by_id[f"outlook_{user_tag}_live_item_1"].body_text == "Hello from Outlook"


def test_gmail_folders_star_snooze_restore_and_bin_management(test_db, monkeypatch):
    from datetime import timedelta

    user = User(
        id="usr_folders",
        email="alex@example.com",
        full_name="Alex Folders",
        password_hash=hash_password("secret123"),
        email_verified=True,
        auth_provider="google",
        is_demo=False,
    )
    acc = EmailAccount(
        id="acc_gf",
        user_id=user.id,
        provider="gmail",
        email_address="alex@example.com",
        display_name="Alex Gmail",
        is_demo=False,
        is_primary=True,
        access_token_enc=encrypt_token("fake-access"),
        refresh_token_enc=encrypt_token("fake-refresh"),
    )
    user_tag = hashlib.sha1(user.id.encode("utf-8")).hexdigest()[:8]
    now = datetime.now(timezone.utc)
    thr_bin = Thread(id="thr_gf_bin", user_id=user.id, subject="Trashed Note", updated_at=now)
    thr_main = Thread(id="thr_gf_main", user_id=user.id, subject="Primary Project", updated_at=now)
    test_db.add_all([user, acc, thr_bin, thr_main])

    test_db.add_all(
        [
            Message(
                id=f"gmail_{user_tag}_f_primary",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_main.id,
                sender_name="Client",
                sender_email="client@example.com",
                recipient_email=acc.email_address,
                body_text="Primary email",
                received_at=now,
                gmail_category="personal",
                is_starred=False,
            ),
            Message(
                id=f"gmail_{user_tag}_f_promo",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_main.id,
                sender_name="Store",
                sender_email="promo@store.example",
                recipient_email=acc.email_address,
                body_text="50% off sale",
                received_at=now,
                gmail_category="promotions",
            ),
            Message(
                id=f"gmail_{user_tag}_f_order",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_main.id,
                sender_name="Orders",
                sender_email="orders@shop.example",
                recipient_email=acc.email_address,
                body_text="Your order receipt and tracking #1234",
                received_at=now,
                gmail_category="updates",
            ),
            Message(
                id=f"gmail_{user_tag}_f_sent",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_main.id,
                sender_name="Alex",
                sender_email=acc.email_address,
                recipient_email="client@example.com",
                body_text="Sent update",
                received_at=now,
                is_sent=True,
                is_read=True,
            ),
            Message(
                id=f"gmail_{user_tag}_f_draft",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_main.id,
                sender_name="Alex",
                sender_email=acc.email_address,
                recipient_email="client@example.com",
                body_text="Synced draft",
                received_at=now,
                is_draft=True,
                is_read=True,
            ),
            Message(
                id=f"gmail_{user_tag}_f_bin_1",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_bin.id,
                sender_name="Trash Sender",
                sender_email="trash@example.com",
                recipient_email=acc.email_address,
                body_text="Deleted mail 1",
                received_at=now,
                is_deleted=True,
            ),
            Message(
                id=f"gmail_{user_tag}_f_bin_2",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_bin.id,
                sender_name="Trash Sender 2",
                sender_email="trash2@example.com",
                recipient_email=acc.email_address,
                body_text="Deleted mail 2",
                received_at=now,
                is_deleted=True,
            ),
            Message(
                id=f"gmail_{user_tag}_f_spam",
                user_id=user.id,
                account_id=acc.id,
                thread_id=thr_main.id,
                sender_name="Spammer",
                sender_email="spam@bad.example",
                recipient_email=acc.email_address,
                body_text="Spam offer",
                received_at=now,
                is_spam=True,
            ),
        ]
    )
    test_db.commit()

    recorded_calls: list[tuple[str, str, str | None]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = request.content.decode("utf-8") if request.content else None
        recorded_calls.append((request.method, request.url.path, body))
        return httpx.Response(200, json={"id": "ok"})

    transport = httpx.MockTransport(handler)
    orig_client = httpx.Client

    def mock_client(*args, **kwargs):
        kwargs["transport"] = transport
        return orig_client(*args, **kwargs)

    monkeypatch.setattr("app.services.providers.gmail.httpx.Client", mock_client)

    def override_get_db():
        yield test_db

    app.dependency_overrides[get_db] = override_get_db
    try:
        token = create_access_token(user.id, user.email)
        client = TestClient(app)
        headers = {"Authorization": f"Bearer {token}"}

        # 1. Primary Inbox shows Primary only (excludes promotions, order updates, sent, drafts, spam, bin)
        inbox_ids = {m["id"] for m in client.get("/api/emails", params={"folder": "inbox"}, headers=headers).json()}
        assert inbox_ids == {f"gmail_{user_tag}_f_primary"}

        # Overview briefing & inbox stats also stay Primary-only
        briefing = client.get("/api/briefing", headers=headers).json()
        assert briefing["counts"]["active_inbox"] == 1

        assert {m["id"] for m in client.get("/api/emails", params={"folder": "purchases"}, headers=headers).json()} == {
            f"gmail_{user_tag}_f_order"
        }
        assert {m["id"] for m in client.get("/api/emails", params={"folder": "sent"}, headers=headers).json()} == {
            f"gmail_{user_tag}_f_sent"
        }
        assert {m["id"] for m in client.get("/api/emails", params={"folder": "drafts"}, headers=headers).json()} == {
            f"gmail_{user_tag}_f_draft"
        }
        assert {m["id"] for m in client.get("/api/emails", params={"folder": "spam"}, headers=headers).json()} == {
            f"gmail_{user_tag}_f_spam"
        }
        assert {m["id"] for m in client.get("/api/emails", params={"folder": "bin"}, headers=headers).json()} == {
            f"gmail_{user_tag}_f_bin_1",
            f"gmail_{user_tag}_f_bin_2",
        }

        # 2. Star & Snooze two-way behavior
        primary_id = f"gmail_{user_tag}_f_primary"
        star_res = client.patch(f"/api/emails/{primary_id}/status", json={"is_starred": True}, headers=headers)
        assert star_res.status_code == 200
        assert star_res.json()["is_starred"] is True
        assert {m["id"] for m in client.get("/api/emails", params={"folder": "starred"}, headers=headers).json()} == {
            primary_id
        }

        snooze_until = (datetime.now(timezone.utc) + timedelta(hours=4)).isoformat()
        snz_res = client.patch(f"/api/emails/{primary_id}/status", json={"snoozed_until": snooze_until}, headers=headers)
        assert snz_res.status_code == 200
        assert client.get("/api/emails", params={"folder": "inbox"}, headers=headers).json() == []
        assert {m["id"] for m in client.get("/api/emails", params={"folder": "snoozed"}, headers=headers).json()} == {
            primary_id
        }
        client.patch(f"/api/emails/{primary_id}/status", json={"clear_snooze": True}, headers=headers)
        assert {m["id"] for m in client.get("/api/emails", params={"folder": "inbox"}, headers=headers).json()} == {
            primary_id
        }

        # 3. Thread detail excludes Bin unless include_deleted=true, and Restore moves out of Bin
        thr_without_bin = client.get(f"/api/threads/{thr_bin.id}", headers=headers)
        assert thr_without_bin.status_code == 200
        assert thr_without_bin.json()["messages"] == []
        thr_with_bin = client.get(
            f"/api/threads/{thr_bin.id}", params={"include_deleted": True}, headers=headers
        )
        assert thr_with_bin.status_code == 200
        assert len(thr_with_bin.json()["messages"]) == 2

        bin1_id = f"gmail_{user_tag}_f_bin_1"
        restore_res = client.patch(f"/api/emails/{bin1_id}/status", json={"is_deleted": False}, headers=headers)
        assert restore_res.status_code == 200
        assert restore_res.json()["is_deleted"] is False
        assert any(method == "POST" and path.endswith("/f_bin_1/untrash") for method, path, _ in recorded_calls)

        # 4. Empty Bin removes remaining Bin messages locally from Inbox Lens
        empty_res = client.post("/api/emails/bin/empty", headers=headers)
        assert empty_res.status_code == 200
        assert empty_res.json()["removed_count"] == 1
        assert client.get("/api/emails", params={"folder": "bin"}, headers=headers).json() == []
        # Restore endpoint should clear is_deleted & leave restored message in Primary Inbox
        assert {m["id"] for m in client.get("/api/emails", params={"folder": "inbox"}, headers=headers).json()} == {
            primary_id,
            bin1_id,
        }
        del_perm = client.delete(f"/api/emails/{bin1_id}/permanent", headers=headers)
        assert del_perm.status_code == 200
        assert del_perm.json()["status"] == "deleted"
        assert {m["id"] for m in client.get("/api/emails", params={"folder": "inbox"}, headers=headers).json()} == {
            primary_id,
        }
    finally:
        app.dependency_overrides.clear()
