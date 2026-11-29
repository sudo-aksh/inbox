"""Mail provider plugin registry for Inbox Lens."""

from typing import Optional

from app.services.providers.base import MailProviderPlugin
from app.services.providers.gmail import (
    GmailPlugin,
    extract_gmail_message_id,
    extract_gmail_thread_id,
)
from app.services.providers.outlook import OutlookPlugin

_PLUGINS: dict[str, MailProviderPlugin] = {
    "gmail": GmailPlugin(),
    "outlook": OutlookPlugin(),
}


def get_provider_plugin(provider: str) -> Optional[MailProviderPlugin]:
    """Return the registered plugin for a connected provider name."""
    return _PLUGINS.get(provider.lower().strip())


__all__ = [
    "GmailPlugin",
    "MailProviderPlugin",
    "OutlookPlugin",
    "extract_gmail_message_id",
    "extract_gmail_thread_id",
    "get_provider_plugin",
]
