"""PostgreSQL / SQLite compatible multi-tenant ORM models for Inbox Lens."""

from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    TypeDecorator,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

# Use native JSONB on PostgreSQL and standard JSON on SQLite, storing Python None as SQL NULL.
JSONVariant = JSONB(none_as_null=True).with_variant(JSON(none_as_null=True), "sqlite")


class UTCDateTime(TypeDecorator):
    """Store timestamps in UTC and always return timezone-aware UTC datetimes on read."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value: Optional[datetime], dialect):
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    def process_result_value(self, value: Optional[datetime], dialect):
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)


def utcnow() -> datetime:
    """Return current timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


class User(Base):
    """Workspace user account for sign-in and multi-tenant data isolation."""

    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    role_title: Mapped[str] = mapped_column(
        String(120), default="Workspace Member", nullable=False
    )
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    auth_provider: Mapped[str] = mapped_column(String(32), default="local", nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, nullable=False
    )


class EmailAccount(Base):
    """Connected email account belonging to a specific user."""

    __tablename__ = "email_accounts"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    email_address: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    display_name: Mapped[str] = mapped_column(String(255), nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    intelligence_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_paused: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_synced_at: Mapped[Optional[datetime]] = mapped_column(
        UTCDateTime(), nullable=True
    )
    access_token_enc: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    refresh_token_enc: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    connected_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, nullable=False
    )

    messages: Mapped[list["Message"]] = relationship(
        back_populates="account", cascade="all, delete-orphan"
    )
    drafts: Mapped[list["Draft"]] = relationship(
        back_populates="account", cascade="all, delete-orphan"
    )


class MailGroup(Base):
    """Shared team / group inbox workspace owned by a user."""

    __tablename__ = "mail_groups"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    initials: Mapped[str] = mapped_column(String(8), nullable=False)
    email_address: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    is_private: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    allow_member_replies: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    member_approval_policy: Mapped[str] = mapped_column(
        String(64), default="Group owners", nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, nullable=False
    )

    members: Mapped[list["GroupMember"]] = relationship(
        back_populates="group", cascade="all, delete-orphan"
    )
    messages: Mapped[list["Message"]] = relationship(back_populates="group")


class GroupMember(Base):
    """Member belonging to a MailGroup."""

    __tablename__ = "group_members"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    group_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("mail_groups.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(32), default="Member", nullable=False)
    joined_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, nullable=False
    )

    group: Mapped["MailGroup"] = relationship(back_populates="members")


class Thread(Base):
    """Email conversation thread with cached thread-level AI intelligence."""

    __tablename__ = "threads"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    subject: Mapped[str] = mapped_column(String(500), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, nullable=False, index=True
    )
    thread_intelligence: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSONVariant, nullable=True
    )

    messages: Mapped[list["Message"]] = relationship(
        back_populates="thread",
        cascade="all, delete-orphan",
        order_by="Message.received_at.asc()",
    )
    drafts: Mapped[list["Draft"]] = relationship(
        back_populates="thread", cascade="all, delete-orphan"
    )
    follow_ups: Mapped[list["FollowUpReminder"]] = relationship(
        back_populates="thread", cascade="all, delete-orphan"
    )


class Message(Base):
    """Individual email message belonging to a user, account, and thread."""

    __tablename__ = "messages"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    account_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("email_accounts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    thread_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("threads.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    group_id: Mapped[Optional[str]] = mapped_column(
        String(100),
        ForeignKey("mail_groups.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    sender_name: Mapped[str] = mapped_column(String(255), nullable=False)
    sender_email: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    recipient_email: Mapped[str] = mapped_column(String(255), nullable=False)
    recipient_role: Mapped[str] = mapped_column(
        String(32), default="Direct To", nullable=False
    )
    body_text: Mapped[str] = mapped_column(Text, nullable=False)
    received_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, nullable=False, index=True
    )
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_archived: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, index=True
    )
    is_deleted: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, index=True
    )
    is_spam: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, index=True
    )
    is_starred: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, index=True
    )
    is_sent: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, index=True
    )
    is_draft: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, index=True
    )
    gmail_category: Mapped[Optional[str]] = mapped_column(
        String(32), nullable=True, index=True
    )
    snoozed_until: Mapped[Optional[datetime]] = mapped_column(
        UTCDateTime(), nullable=True, index=True
    )
    attachments: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONVariant, default=list, nullable=False
    )
    ai_analysis: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSONVariant, nullable=True
    )

    account: Mapped["EmailAccount"] = relationship(back_populates="messages")
    thread: Mapped["Thread"] = relationship(back_populates="messages")
    group: Mapped[Optional["MailGroup"]] = relationship(back_populates="messages")


class Draft(Base):
    """Saved or AI-generated email draft awaiting user review/send."""

    __tablename__ = "drafts"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    thread_id: Mapped[Optional[str]] = mapped_column(
        String(100),
        ForeignKey("threads.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    account_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("email_accounts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    recipient_email: Mapped[str] = mapped_column(String(255), nullable=False)
    subject: Mapped[str] = mapped_column(String(500), nullable=False)
    body_text: Mapped[str] = mapped_column(Text, nullable=False)
    tone: Mapped[str] = mapped_column(String(50), default="Professional", nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), default="draft", nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )

    account: Mapped["EmailAccount"] = relationship(back_populates="drafts")
    thread: Mapped[Optional["Thread"]] = relationship(back_populates="drafts")


class FollowUpReminder(Base):
    """Tracked follow-up reminder on a thread or message."""

    __tablename__ = "follow_up_reminders"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    thread_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("threads.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    message_id: Mapped[Optional[str]] = mapped_column(
        String(100),
        ForeignKey("messages.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    note: Mapped[str] = mapped_column(String(500), nullable=False)
    remind_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), nullable=False, index=True
    )
    status: Mapped[str] = mapped_column(
        String(32), default="pending", nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, nullable=False
    )

    thread: Mapped["Thread"] = relationship(back_populates="follow_ups")


class ResourceItem(Base):
    """Saved document, PDF, or link in the user's Resource Hub."""

    __tablename__ = "resources"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    resource_type: Mapped[str] = mapped_column(String(32), default="Link", nullable=False)
    collection: Mapped[str] = mapped_column(String(100), default="Research", nullable=False, index=True)
    source_name: Mapped[str] = mapped_column(String(200), default="Workspace", nullable=False)
    meta_text: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    url: Mapped[Optional[str]] = mapped_column(String(1000), nullable=True)
    is_important: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    message_id: Mapped[Optional[str]] = mapped_column(
        String(100),
        ForeignKey("messages.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, nullable=False
    )


class UserPreference(Base):
    """Per-user priority preferences, UI defaults, and AI privacy settings."""

    __tablename__ = "user_preferences"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
        index=True,
    )
    important_senders: Mapped[list[str]] = mapped_column(
        JSONVariant, default=list, nullable=False
    )
    important_topics: Mapped[list[str]] = mapped_column(
        JSONVariant, default=list, nullable=False
    )
    followup_stale_days: Mapped[int] = mapped_column(
        Integer, default=2, nullable=False
    )
    learn_from_feedback: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    ai_processing_enabled: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    daily_briefing_enabled: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    group_low_priority: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False
    )
    theme: Mapped[str] = mapped_column(String(20), default="light", nullable=False)
    workspace_settings: Mapped[dict[str, Any]] = mapped_column(
        JSONVariant, default=dict, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )


class AutomationRule(Base):
    """Per-user automation workflow rule."""

    __tablename__ = "automation_rules"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        String(100),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(String(500), nullable=False)
    trigger_type: Mapped[str] = mapped_column(String(64), nullable=False)
    action_type: Mapped[str] = mapped_column(String(64), nullable=False)
    is_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    config: Mapped[dict[str, Any]] = mapped_column(
        JSONVariant, default=dict, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime(), default=utcnow, onupdate=utcnow, nullable=False
    )
