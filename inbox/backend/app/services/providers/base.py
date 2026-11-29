"""Base protocol for mail provider plugins sitting beneath Inbox Lens."""

from typing import Optional, Protocol

from sqlalchemy.orm import Session

from app.models import EmailAccount, Message


class MailProviderPlugin(Protocol):
    """Contract implemented by each mail provider connector (Gmail, Outlook, etc.)."""

    provider_name: str

    def sync_messages(
        self,
        db: Session,
        account: EmailAccount,
        *,
        user_tag: str,
        access_token: str,
        limit: Optional[int] = None,
    ) -> int:
        """Synchronize mailbox messages and two-way state into the local database."""
        ...

    def sync_message_status(
        self,
        db: Session,
        account: EmailAccount,
        msg: Message,
        *,
        access_token: str,
        is_read: Optional[bool] = None,
        is_archived: Optional[bool] = None,
        is_deleted: Optional[bool] = None,
        is_spam: Optional[bool] = None,
        is_starred: Optional[bool] = None,
    ) -> tuple[bool, Optional[str]]:
        """Push read/archive/trash/spam mutations back to the provider."""
        ...

    def send_message(
        self,
        db: Session,
        account: EmailAccount,
        *,
        access_token: str,
        recipient_email: str,
        subject: str,
        body_text: str,
        gmail_thread_id: Optional[str] = None,
    ) -> Optional[str]:
        """Deliver a user-approved email through the provider and return provider message ID."""
        ...

    def download_attachment(
        self,
        db: Session,
        account: EmailAccount,
        msg: Message,
        *,
        access_token: str,
        filename: str,
        content_type: str = "application/octet-stream",
        attachment_id: Optional[str] = None,
        attachment_index: Optional[int] = None,
    ) -> tuple[bytes, str, str]:
        """Download attachment bytes, returning (raw_bytes, filename, content_type)."""
        ...
