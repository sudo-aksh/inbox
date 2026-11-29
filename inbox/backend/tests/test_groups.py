"""Tests for WhatsApp-style Group Mail routing, backfill, send, sync, and reply policy."""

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
from app.models import EmailAccount, GroupMember, Message, Thread, User
from app.services.auth_service import create_access_token, hash_password
from app.services.crypto import encrypt_token
from app.services.oauth_service import sync_account_messages


def _b64(text: str) -> str:
    return base64.urlsafe_b64encode(text.encode("utf-8")).decode("ascii").rstrip("=")


@pytest.fixture()
def grp_client(monkeypatch):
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


def test_group_creation_backfill_send_sync_and_reply_policy(grp_client, monkeypatch):
    db, client = grp_client
    user = User(
        id="usr_grp",
        email="owner@company.com",
        full_name="Owner User",
        password_hash=hash_password("secret123"),
        email_verified=True,
        auth_provider="local",
        is_demo=False,
    )
    acc = EmailAccount(
        id="acc_grp",
        user_id=user.id,
        provider="gmail",
        email_address="owner@company.com",
        display_name="Owner Gmail",
        is_demo=False,
        is_primary=True,
        access_token_enc=encrypt_token("fake-tok"),
        refresh_token_enc=encrypt_token("fake-ref"),
    )
    now = datetime.now(timezone.utc)
    thr_existing = Thread(
        id="thr_existing_grp",
        user_id=user.id,
        subject="Support Ticket #42",
        updated_at=now,
    )
    user_tag = hashlib.sha1(user.id.encode("utf-8")).hexdigest()[:8]
    pre_existing_id = f"gmail_{user_tag}_pre_existing"
    # Pre-existing email sent to the group alias before the group was created
    msg_existing = Message(
        id=pre_existing_id,
        user_id=user.id,
        account_id=acc.id,
        thread_id=thr_existing.id,
        sender_name="Alice",
        sender_email="alice@company.com",
        recipient_email="Support Team <support@company.com>",
        body_text="Need help with ticket #42",
        received_at=now,
        is_read=False,
    )
    db.add_all([user, acc, thr_existing, msg_existing])
    db.commit()

    headers = {"Authorization": f"Bearer {create_access_token(user.id, user.email)}"}

    # 1. Creating the group automatically adds Owner and backfills msg_pre_existing into Conversations
    create_res = client.post(
        "/api/groups",
        json={
            "name": "Support Team",
            "email_address": "support@company.com",
            "is_private": True,
            "allow_member_replies": True,
            "member_approval_policy": "Group owners",
        },
        headers=headers,
    )
    assert create_res.status_code == 201
    grp_id = create_res.json()["id"]
    assert create_res.json()["unread_count"] == 1

    detail = client.get(f"/api/groups/{grp_id}", headers=headers).json()
    assert [m["id"] for m in detail["conversations"]] == [pre_existing_id]
    assert detail["members"][0]["role"] == "Owner"

    # 2. Sending inside Group Mail sends to support@company.com and links the outbound message to group_id
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path.endswith("/messages/send"):
            return httpx.Response(200, json={"id": "sent_grp_msg_1"})
        if path.endswith("/messages"):
            labels = request.url.params.get_list("labelIds")
            if labels == ["INBOX"]:
                return httpx.Response(
                    200,
                    json={"messages": [{"id": "pre_existing"}, {"id": "inbound_reply_1"}]},
                )
            if labels == ["SENT"]:
                return httpx.Response(200, json={"messages": [{"id": "sent_grp_msg_1"}]})
            if labels in (
                ["DRAFT"],
                ["SPAM"],
                ["STARRED"],
                ["TRASH"],
                ["UNREAD"],
                ["CATEGORY_PERSONAL"],
                ["CATEGORY_PROMOTIONS"],
                ["CATEGORY_SOCIAL"],
                ["CATEGORY_UPDATES"],
                ["CATEGORY_FORUMS"],
            ):
                return httpx.Response(200, json={"messages": []})
            return httpx.Response(
                200,
                json={
                    "messages": [
                        {"id": "pre_existing"},
                        {"id": "inbound_reply_1"},
                        {"id": "sent_grp_msg_1"},
                    ]
                },
            )
        gid = path.rsplit("/", 1)[-1]
        if gid == "inbound_reply_1":
            return httpx.Response(
                200,
                json={
                    "id": "inbound_reply_1",
                    "threadId": "thr_existing_grp",
                    "labelIds": ["INBOX", "UNREAD", "CATEGORY_PERSONAL"],
                    "payload": {
                        "headers": [
                            {"name": "Subject", "value": "Re: [Support Team] Login help"},
                            {"name": "From", "value": "Bob <bob@company.com>"},
                            {"name": "To", "value": "support@company.com"},
                            {"name": "Date", "value": "Sun, 29 Nov 2026 11:30:00 +0000"},
                        ],
                        "mimeType": "text/plain",
                        "body": {"data": _b64("I can take this ticket")},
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

    send_res = client.post(
        "/api/emails/send",
        json={
            "account_id": acc.id,
            "group_id": grp_id,
            "recipient_email": "support@company.com",
            "subject": "[Support Team] Morning check-in",
            "body_text": "All clear this morning",
        },
        headers=headers,
    )
    assert send_res.status_code == 201
    assert send_res.json()["message"]["group_id"] == grp_id

    # 3. Syncing an incoming reply addressed to support@company.com automatically routes it into group_id
    sync_account_messages(db, acc, limit=10)
    detail_after = client.get(f"/api/groups/{grp_id}", headers=headers).json()
    conv_ids = {m["id"] for m in detail_after["conversations"]}
    assert conv_ids == {
        pre_existing_id,
        f"gmail_{user_tag}_sent_grp_msg_1",
        f"gmail_{user_tag}_inbound_reply_1",
    }

    # 4. Member reply restriction enforced when allow_member_replies=False and sender is Member
    member_acc = EmailAccount(
        id="acc_member",
        user_id=user.id,
        provider="gmail",
        email_address="junior@company.com",
        display_name="Junior Member",
        is_demo=False,
        is_primary=False,
    )
    db.add(member_acc)
    db.add(
        GroupMember(
            id="gm_junior",
            group_id=grp_id,
            name="Junior",
            email="junior@company.com",
            role="Member",
            joined_at=now,
        )
    )
    db.commit()

    client.patch(
        f"/api/groups/{grp_id}",
        json={"allow_member_replies": False},
        headers=headers,
    )
    blocked_res = client.post(
        "/api/emails/send",
        json={
            "account_id": member_acc.id,
            "group_id": grp_id,
            "recipient_email": "support@company.com",
            "subject": "Re: [Support Team] Morning check-in",
            "body_text": "Should be blocked for Member role",
        },
        headers=headers,
    )
    assert blocked_res.status_code == 403


def test_group_broadcast_delivers_individual_emails_per_member(grp_client, monkeypatch):
    import json
    from email import policy
    from email.parser import BytesParser

    db, client = grp_client
    user = User(
        id="usr_bcast",
        email="owner@company.com",
        full_name="Owner User",
        password_hash=hash_password("secret123"),
        email_verified=True,
        auth_provider="local",
        is_demo=False,
    )
    acc = EmailAccount(
        id="acc_bcast",
        user_id=user.id,
        provider="gmail",
        email_address="owner@company.com",
        display_name="Owner Gmail",
        is_demo=False,
        is_primary=True,
        access_token_enc=encrypt_token("fake-tok"),
        refresh_token_enc=encrypt_token("fake-ref"),
    )
    db.add_all([user, acc])
    db.commit()
    headers = {"Authorization": f"Bearer {create_access_token(user.id, user.email)}"}

    # 1. Create group without specifying email_address (auto-generated internal group address)
    grp_res = client.post(
        "/api/groups",
        json={"name": "Frequent Clients"},
        headers=headers,
    )
    assert grp_res.status_code == 201
    grp = grp_res.json()
    assert grp["email_address"].endswith("@group.inboxlens.local")

    # 2. Sending before adding members returns helpful 400
    empty_send = client.post(
        "/api/emails/send",
        json={
            "account_id": acc.id,
            "group_id": grp["id"],
            "recipient_email": grp["email_address"],
            "subject": "Weekly update",
            "body_text": "Hi all",
        },
        headers=headers,
    )
    assert empty_send.status_code == 400

    # 3. Add two frequent contacts to the group
    for name, email_addr in [("Bob", "bob@example.com"), ("Carol", "carol@example.com")]:
        add_res = client.post(
            f"/api/groups/{grp['id']}/members",
            json={"name": name, "email": email_addr, "role": "Member"},
            headers=headers,
        )
        assert add_res.status_code == 201

    delivered_to: list[str] = []
    send_counter = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal send_counter
        if request.url.path.endswith("/messages/send"):
            payload = json.loads(request.content.decode("utf-8"))
            raw = base64.urlsafe_b64decode(payload["raw"] + "==")
            parsed = BytesParser(policy=policy.default).parsebytes(raw)
            delivered_to.append(str(parsed["To"]))
            send_counter += 1
            return httpx.Response(200, json={"id": f"sent_ind_{send_counter}"})
        return httpx.Response(200, json={})

    transport = httpx.MockTransport(handler)
    orig_client = httpx.Client

    def mock_client(*args, **kwargs):
        kwargs["transport"] = transport
        return orig_client(*args, **kwargs)

    monkeypatch.setattr("app.services.providers.gmail.httpx.Client", mock_client)

    # 4. Send once to the group -> delivers 2 individual emails (Bob and Carol, skipping owner)
    send_res = client.post(
        "/api/emails/send",
        json={
            "account_id": acc.id,
            "group_id": grp["id"],
            "recipient_email": grp["email_address"],
            "subject": "[Frequent Clients] Launch tomorrow",
            "body_text": "Hi team, launching at 9 AM!",
        },
        headers=headers,
    )
    assert send_res.status_code == 201
    data = send_res.json()
    assert data["recipient_count"] == 2
    assert set(data["delivered_recipients"]) == {"bob@example.com", "carol@example.com"}
    assert set(delivered_to) == {"bob@example.com", "carol@example.com"}
    assert len(delivered_to) == 2

