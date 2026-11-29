"""Multi-user OAuth 2.0 connection, account controls, sync, disconnect, and privacy."""

from datetime import datetime, timezone
import hashlib
import logging
from typing import Optional
from urllib.parse import urlencode
from uuid import uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session, sessionmaker

from app.config import get_settings
from app.database import get_db
from app.models import EmailAccount, MailGroup, Message, ResourceItem, User
from app.routers.ai import analyze_pending_for_user
from app.routers.users import find_or_create_google_user, get_current_user, user_to_out
from app.schemas import (
    AccountOut,
    AccountSyncResponse,
    AccountUpdateRequest,
    AuthTokenResponse,
    GoogleIdTokenLoginRequest,
    ImapAccountCreateRequest,
    OAuthCallbackResponse,
    OAuthLoginResponse,
    PrivacyInfoResponse,
    PrivacyLearningClearResponse,
)
from app.services.auth_service import (
    create_access_token,
    create_oauth_state_token,
    decode_oauth_state_token,
)
from app.services.briefing_service import parse_analysis
from app.services.oauth_service import (
    GMAIL_READONLY_SCOPES,
    GMAIL_SCOPES,
    OUTLOOK_READONLY_SCOPES,
    OUTLOOK_SCOPES,
    build_gmail_auth_url,
    build_google_login_url,
    build_outlook_auth_url,
    encrypt_token,
    exchange_gmail_code,
    exchange_outlook_code,
    is_encryption_configured,
    sync_account_details,
    sync_account_messages,
    verify_google_id_token,
)
from app.services.preferences_service import ensure_default_preferences

router = APIRouter(tags=["OAuth & Accounts"])


def account_to_out(acc: EmailAccount) -> AccountOut:
    """Serialize EmailAccount safely without exposing OAuth tokens."""
    return AccountOut(
        id=acc.id,
        provider=acc.provider,
        email_address=acc.email_address,
        display_name=acc.display_name,
        is_demo=acc.is_demo,
        is_primary=acc.is_primary,
        intelligence_enabled=acc.intelligence_enabled,
        is_paused=acc.is_paused,
        last_synced_at=acc.last_synced_at,
        connected_at=acc.connected_at,
    )


def _upsert_live_account(
    db: Session,
    user_id: str,
    provider: str,
    email_address: str,
    display_name: str,
    access_token: str,
    refresh_token: str | None,
) -> EmailAccount:
    """Create or update a user-owned live OAuth EmailAccount with Fernet-encrypted tokens."""
    existing = (
        db.query(EmailAccount)
        .filter(
            EmailAccount.user_id == user_id,
            EmailAccount.provider == provider,
            EmailAccount.email_address == email_address,
        )
        .first()
    )
    now = datetime.now(timezone.utc)
    access_enc = encrypt_token(access_token)
    refresh_enc = encrypt_token(refresh_token) if refresh_token else None

    if existing:
        existing.display_name = display_name
        existing.access_token_enc = access_enc
        if refresh_enc:
            existing.refresh_token_enc = refresh_enc
        existing.is_paused = False
        existing.connected_at = now
        db.commit()
        db.refresh(existing)
        return existing

    slug = hashlib.sha1(
        f"{user_id}:{provider}:{email_address}".encode("utf-8")
    ).hexdigest()[:10]
    is_first_account = (
        db.query(EmailAccount).filter(EmailAccount.user_id == user_id).count() == 0
    )
    account = EmailAccount(
        id=f"acc_{provider}_{slug}",
        user_id=user_id,
        provider=provider,
        email_address=email_address,
        display_name=display_name,
        is_demo=False,
        is_primary=is_first_account,
        intelligence_enabled=True,
        is_paused=False,
        access_token_enc=access_enc,
        refresh_token_enc=refresh_enc,
        connected_at=now,
    )
    db.add(account)
    db.commit()
    db.refresh(account)
    return account


logger = logging.getLogger(__name__)


def _background_analyze_recent(bind, user_id: str, account_id: str, limit: int = 25) -> None:
    """Analyze newest unanalyzed active emails in background after sync."""
    SessionFactory = sessionmaker(autocommit=False, autoflush=False, bind=bind)
    bg_db = SessionFactory()
    try:
        account = bg_db.query(EmailAccount).filter(EmailAccount.id == account_id).first()
        if not account or not account.intelligence_enabled:
            return
        pref = ensure_default_preferences(bg_db, user_id)
        if not pref.ai_processing_enabled:
            return
        analyze_pending_for_user(bg_db, user_id=user_id, account_id=account_id, limit=limit)
    except Exception:
        bg_db.rollback()
        logger.exception("Background AI analysis failed for account %s", account_id)
    finally:
        bg_db.close()


def _background_sync_all(bind, account_id: str) -> None:
    """Sync remaining mailbox history in the background after initial OAuth login."""
    SessionFactory = sessionmaker(autocommit=False, autoflush=False, bind=bind)
    bg_db = SessionFactory()
    try:
        account = bg_db.query(EmailAccount).filter(EmailAccount.id == account_id).first()
        if not account or account.is_paused or not account.access_token_enc:
            return
        sync_account_messages(bg_db, account, limit=None)
        account.last_synced_at = datetime.now(timezone.utc)
        bg_db.commit()
        if account.intelligence_enabled:
            pref = ensure_default_preferences(bg_db, account.user_id)
            if pref.ai_processing_enabled:
                analyze_pending_for_user(
                    bg_db, user_id=account.user_id, account_id=account.id, limit=25
                )
    except Exception:
        bg_db.rollback()
        logger.exception("Background full sync failed for account %s", account_id)
    finally:
        bg_db.close()


def _auto_sync_after_oauth(
    db: Session,
    account: EmailAccount,
    background_tasks: Optional[BackgroundTasks] = None,
) -> int:
    """Sync initial batch right after OAuth and queue full mailbox sync in background."""
    try:
        synced = sync_account_messages(db, account, limit=100)
        account.last_synced_at = datetime.now(timezone.utc)
        db.commit()
        db.refresh(account)
        if background_tasks is not None:
            background_tasks.add_task(_background_sync_all, db.get_bind(), account.id)
        return synced
    except Exception:
        db.rollback()
        logger.exception("Auto-sync after OAuth failed for account %s", account.id)
        return 0


def _complete_google_sso_callback(
    *,
    code: str,
    state_payload: dict,
    db: Session,
    background_tasks: Optional[BackgroundTasks] = None,
):
    """Complete Google Sign-In OAuth callback and optionally attach Gmail mailbox."""
    settings = get_settings()
    try:
        profile = exchange_gmail_code(
            code, redirect_uri=settings.google_login_redirect_uri
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502, detail=f"Google Sign-In exchange failed: {exc}"
        ) from exc

    if not profile.get("verified_email"):
        raise HTTPException(
            status_code=400,
            detail="Google account email must be verified before signing in.",
        )

    user, is_new = find_or_create_google_user(
        db,
        email=profile["email_address"],
        full_name=profile["display_name"],
    )

    synced = 0
    if state_payload.get("provider") == "google_gmail" and is_encryption_configured():
        account = _upsert_live_account(
            db=db,
            user_id=user.id,
            provider="gmail",
            email_address=profile["email_address"],
            display_name=profile["display_name"],
            access_token=profile["access_token"],
            refresh_token=profile.get("refresh_token"),
        )
        synced = _auto_sync_after_oauth(db, account, background_tasks=background_tasks)

    access_token = create_access_token(user.id, user.email)
    if state_payload.get("redirect"):
        qs_params: dict[str, object] = {
            "auth_provider": "google",
            "access_token": access_token,
            "is_new_user": str(is_new).lower(),
        }
        if state_payload.get("provider") == "google_gmail":
            qs_params["synced"] = synced
        return RedirectResponse(
            url=f"{settings.FRONTEND_URL.rstrip('/')}/?{urlencode(qs_params)}"
        )

    return AuthTokenResponse(access_token=access_token, user=user_to_out(user))


@router.get("/auth/google/login", response_model=OAuthLoginResponse)
def google_sso_login(
    redirect_to_frontend: bool = Query(default=False),
    include_gmail: bool = Query(default=False),
    read_only: bool = Query(default=False),
) -> OAuthLoginResponse:
    """Start Google Sign-In OAuth flow (unauthenticated) proving real Gmail ownership."""
    provider_tag = "google_gmail" if include_gmail else "google"
    state = create_oauth_state_token(
        user_id="google_sso",
        provider=provider_tag,
        redirect_to_frontend=redirect_to_frontend,
    )
    try:
        auth_url, scopes = build_google_login_url(
            state=state, include_gmail=include_gmail, read_only=read_only
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return OAuthLoginResponse(
        provider="google", auth_url=auth_url, state=state, scopes=scopes
    )


@router.get("/auth/google/callback", response_model=AuthTokenResponse)
def google_sso_callback(
    background_tasks: BackgroundTasks,
    code: str = Query(..., min_length=1),
    state: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
):
    """Verify Google Sign-In callback, create/login verified User, and issue app JWT."""
    state_payload = decode_oauth_state_token(
        state, expected_provider=("google", "google_gmail")
    )
    if not state_payload:
        raise HTTPException(
            status_code=400,
            detail="Invalid or expired Google Sign-In state. Restart from /api/auth/google/login.",
        )
    return _complete_google_sso_callback(
        code=code, state_payload=state_payload, db=db, background_tasks=background_tasks
    )


@router.post("/auth/google", response_model=AuthTokenResponse)
def google_id_token_login(
    payload: GoogleIdTokenLoginRequest,
    db: Session = Depends(get_db),
) -> AuthTokenResponse:
    """Authenticate or register via a Google Identity Services ID token from the frontend."""
    try:
        profile = verify_google_id_token(payload.id_token)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=401, detail=f"Invalid Google ID token: {exc}"
        ) from exc

    user, _ = find_or_create_google_user(
        db,
        email=profile["email_address"],
        full_name=profile["display_name"],
        role_title=payload.role_title,
    )
    return AuthTokenResponse(
        access_token=create_access_token(user.id, user.email),
        user=user_to_out(user),
    )


@router.get("/auth/gmail/login", response_model=OAuthLoginResponse)
def gmail_oauth_login(
    read_only: bool = Query(default=False),
    redirect_to_frontend: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
) -> OAuthLoginResponse:
    """Generate a least-privilege Google OAuth authorization URL tied to current_user."""
    state = create_oauth_state_token(
        user_id=current_user.id,
        provider="gmail",
        redirect_to_frontend=redirect_to_frontend,
    )
    try:
        auth_url, scopes = build_gmail_auth_url(state=state, read_only=read_only)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return OAuthLoginResponse(
        provider="gmail", auth_url=auth_url, state=state, scopes=scopes
    )


@router.get("/auth/gmail/callback")
def gmail_oauth_callback(
    background_tasks: BackgroundTasks,
    code: str = Query(..., min_length=1),
    state: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
):
    """Handle Gmail connection callback or shared-URI Google Sign-In callback."""
    state_payload = decode_oauth_state_token(
        state, expected_provider=("gmail", "google", "google_gmail")
    )
    if not state_payload:
        raise HTTPException(
            status_code=400,
            detail="Invalid or expired OAuth state. Restart login/connect flow.",
        )

    if state_payload.get("provider") in ("google", "google_gmail"):
        return _complete_google_sso_callback(
            code=code, state_payload=state_payload, db=db, background_tasks=background_tasks
        )

    user = db.query(User).filter(User.id == state_payload["sub"]).first()
    if not user:
        raise HTTPException(status_code=404, detail="User for OAuth state not found")

    if not is_encryption_configured():
        raise HTTPException(
            status_code=400,
            detail="TOKEN_ENCRYPTION_KEY must be set before connecting live OAuth accounts.",
        )
    try:
        profile = exchange_gmail_code(code)
    except Exception as exc:
        raise HTTPException(
            status_code=502, detail=f"Gmail OAuth exchange failed: {exc}"
        ) from exc

    account = _upsert_live_account(
        db=db,
        user_id=user.id,
        provider="gmail",
        email_address=profile["email_address"],
        display_name=profile["display_name"],
        access_token=profile["access_token"],
        refresh_token=profile.get("refresh_token"),
    )
    synced = _auto_sync_after_oauth(db, account, background_tasks=background_tasks)

    if state_payload.get("redirect"):
        settings = get_settings()
        qs = urlencode(
            {
                "oauth": "connected",
                "provider": "gmail",
                "account_id": account.id,
                "synced": synced,
            }
        )
        return RedirectResponse(url=f"{settings.FRONTEND_URL.rstrip('/')}/?{qs}")

    return OAuthCallbackResponse(
        status="connected",
        account=account_to_out(account),
        synced_messages=synced,
    )


@router.get("/auth/outlook/login", response_model=OAuthLoginResponse)
def outlook_oauth_login(
    read_only: bool = Query(default=False),
    redirect_to_frontend: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
) -> OAuthLoginResponse:
    """Generate a least-privilege Microsoft Graph OAuth authorization URL tied to current_user."""
    state = create_oauth_state_token(
        user_id=current_user.id,
        provider="outlook",
        redirect_to_frontend=redirect_to_frontend,
    )
    try:
        auth_url, scopes = build_outlook_auth_url(state=state, read_only=read_only)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return OAuthLoginResponse(
        provider="outlook", auth_url=auth_url, state=state, scopes=scopes
    )


@router.get("/auth/outlook/callback", response_model=OAuthCallbackResponse)
def outlook_oauth_callback(
    background_tasks: BackgroundTasks,
    code: str = Query(..., min_length=1),
    state: str = Query(..., min_length=1),
    db: Session = Depends(get_db),
):
    """Verify signed OAuth state, exchange Microsoft code, encrypt tokens, and sync."""
    state_payload = decode_oauth_state_token(state, expected_provider="outlook")
    if not state_payload:
        raise HTTPException(
            status_code=400,
            detail="Invalid or expired OAuth state. Restart Outlook login from /api/auth/outlook/login.",
        )

    user = db.query(User).filter(User.id == state_payload["sub"]).first()
    if not user:
        raise HTTPException(status_code=404, detail="User for OAuth state not found")

    if not is_encryption_configured():
        raise HTTPException(
            status_code=400,
            detail="TOKEN_ENCRYPTION_KEY must be set before connecting live OAuth accounts.",
        )
    try:
        profile = exchange_outlook_code(code)
    except Exception as exc:
        raise HTTPException(
            status_code=502, detail=f"Outlook OAuth exchange failed: {exc}"
        ) from exc

    account = _upsert_live_account(
        db=db,
        user_id=user.id,
        provider="outlook",
        email_address=profile["email_address"],
        display_name=profile["display_name"],
        access_token=profile["access_token"],
        refresh_token=profile.get("refresh_token"),
    )
    synced = _auto_sync_after_oauth(db, account, background_tasks=background_tasks)

    if state_payload.get("redirect"):
        settings = get_settings()
        qs = urlencode(
            {
                "oauth": "connected",
                "provider": "outlook",
                "account_id": account.id,
                "synced": synced,
            }
        )
        return RedirectResponse(url=f"{settings.FRONTEND_URL.rstrip('/')}/?{qs}")

    return OAuthCallbackResponse(
        status="connected",
        account=account_to_out(account),
        synced_messages=synced,
    )


@router.get("/accounts", response_model=list[AccountOut])
def list_accounts(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[AccountOut]:
    """List connected email accounts owned by the authenticated user."""
    accounts = (
        db.query(EmailAccount)
        .filter(EmailAccount.user_id == current_user.id)
        .order_by(EmailAccount.connected_at.asc())
        .all()
    )
    return [account_to_out(acc) for acc in accounts]


@router.post(
    "/accounts/imap",
    response_model=AccountOut,
    status_code=status.HTTP_201_CREATED,
)
def connect_imap_account(
    payload: ImapAccountCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AccountOut:
    """Register a custom IMAP/SMTP account profile for the authenticated user."""
    now = datetime.now(timezone.utc)
    is_first = (
        db.query(EmailAccount)
        .filter(EmailAccount.user_id == current_user.id)
        .count()
        == 0
    )
    acc = EmailAccount(
        id=f"acc_imap_{uuid4().hex[:10]}",
        user_id=current_user.id,
        provider="imap",
        email_address=payload.email_address.strip().lower(),
        display_name=payload.display_name.strip(),
        is_demo=False,
        is_primary=is_first,
        intelligence_enabled=True,
        is_paused=False,
        last_synced_at=now,
        connected_at=now,
    )
    db.add(acc)
    db.commit()
    db.refresh(acc)
    return account_to_out(acc)


@router.patch("/accounts/{account_id}", response_model=AccountOut)
def update_account(
    account_id: str,
    payload: AccountUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AccountOut:
    """Update account primary flag, intelligence toggle, pause state, or display name."""
    account = (
        db.query(EmailAccount)
        .filter(
            EmailAccount.id == account_id,
            EmailAccount.user_id == current_user.id,
        )
        .first()
    )
    if not account:
        raise HTTPException(status_code=404, detail="Email account not found")

    if payload.display_name is not None:
        account.display_name = payload.display_name.strip()
    if payload.intelligence_enabled is not None:
        account.intelligence_enabled = payload.intelligence_enabled
    if payload.is_paused is not None:
        account.is_paused = payload.is_paused
    if payload.is_primary is True:
        db.query(EmailAccount).filter(
            EmailAccount.user_id == current_user.id,
            EmailAccount.id != account_id,
        ).update({EmailAccount.is_primary: False})
        account.is_primary = True
    elif payload.is_primary is False:
        account.is_primary = False

    db.commit()
    db.refresh(account)
    return account_to_out(account)


@router.post("/accounts/{account_id}/sync", response_model=AccountSyncResponse)
def sync_account(
    account_id: str,
    background_tasks: BackgroundTasks,
    limit: Optional[int] = Query(default=None, ge=1),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AccountSyncResponse:
    """Fetch messages from the user's connected account (all messages when limit is omitted)."""
    account = (
        db.query(EmailAccount)
        .filter(
            EmailAccount.id == account_id,
            EmailAccount.user_id == current_user.id,
        )
        .first()
    )
    if not account:
        raise HTTPException(status_code=404, detail="Email account not found")
    if account.is_paused:
        raise HTTPException(
            status_code=400,
            detail="Account sync is paused. Unpause or log in again first.",
        )

    now = datetime.now(timezone.utc)
    if not account.access_token_enc:
        account.last_synced_at = now
        db.commit()
        return AccountSyncResponse(
            status="no_oauth_credentials",
            account_id=account.id,
            provider=account.provider,
            is_demo=account.is_demo,
            synced_messages=0,
        )

    try:
        stats = sync_account_details(db, account, limit=limit)
        account.last_synced_at = now
        db.commit()
    except Exception as exc:
        db.rollback()
        logger.exception("Mailbox sync failed for account %s", account.id)
        raise HTTPException(
            status_code=502, detail=f"Mailbox sync failed: {exc}"
        ) from exc

    if account.intelligence_enabled:
        background_tasks.add_task(
            _background_analyze_recent, db.get_bind(), current_user.id, account.id, 25
        )

    return AccountSyncResponse(
        status="synced",
        account_id=account.id,
        provider=account.provider,
        is_demo=False,
        synced_messages=int(stats.get("synced_messages", 0)),
        removed_messages=int(stats.get("removed_messages", 0)),
        provider_inbox_count=stats.get("provider_inbox_count"),
        provider_trash_count=stats.get("provider_trash_count"),
        local_active_inbox=stats.get("local_active_inbox"),
    )


@router.delete("/accounts/{account_id}", status_code=status.HTTP_204_NO_CONTENT)
def disconnect_account(
    account_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Disconnect an email account (requires changing primary first if others exist)."""
    account = (
        db.query(EmailAccount)
        .filter(
            EmailAccount.id == account_id,
            EmailAccount.user_id == current_user.id,
        )
        .first()
    )
    if not account:
        raise HTTPException(status_code=404, detail="Email account not found")
    user_acct_count = (
        db.query(EmailAccount)
        .filter(EmailAccount.user_id == current_user.id)
        .count()
    )
    if account.is_primary and user_acct_count > 1:
        raise HTTPException(
            status_code=400,
            detail="Change primary account before disconnecting this account",
        )
    db.delete(account)
    db.commit()


@router.get("/privacy", response_model=PrivacyInfoResponse)
def get_privacy_disclosure(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PrivacyInfoResponse:
    """Expose clear permission scopes, AI processing controls, and data handling rules."""
    settings = get_settings()
    prefs = ensure_default_preferences(db, current_user.id)
    provider = settings.LLM_PROVIDER.lower().strip()
    active_model = (
        settings.OPENAI_MODEL if provider == "openai" else settings.GEMINI_MODEL
    )
    return PrivacyInfoResponse(
        ai_processing_enabled=prefs.ai_processing_enabled,
        learn_from_feedback=prefs.learn_from_feedback,
        llm_provider=provider,
        llm_model=active_model,
        token_encryption_configured=is_encryption_configured(),
        oauth_scopes={
            "gmail_read_only": GMAIL_READONLY_SCOPES,
            "gmail_full": GMAIL_SCOPES,
            "outlook_read_only": OUTLOOK_READONLY_SCOPES,
            "outlook_full": OUTLOOK_SCOPES,
        },
        data_handling_summary=[
            "All user emails, accounts, drafts, and settings are isolated per authenticated user.",
            "OAuth tokens are encrypted at rest with Fernet and never exposed to clients.",
            "AI endpoints only generate drafts; sending requires an explicit user action.",
            "You can disable AI analysis, clear learning history, or disconnect accounts at any time.",
        ],
    )


@router.post("/privacy/export")
def export_user_data(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    """Export the authenticated user's preferences, resources, groups, and accounts."""
    prefs = ensure_default_preferences(db, current_user.id)
    accounts = [
        account_to_out(a).model_dump(mode="json")
        for a in db.query(EmailAccount)
        .filter(EmailAccount.user_id == current_user.id)
        .all()
    ]
    resources = [
        {
            "id": r.id,
            "title": r.title,
            "resource_type": r.resource_type,
            "collection": r.collection,
            "is_important": r.is_important,
        }
        for r in db.query(ResourceItem)
        .filter(ResourceItem.user_id == current_user.id)
        .all()
    ]
    groups = [
        {"id": g.id, "name": g.name, "email_address": g.email_address}
        for g in db.query(MailGroup)
        .filter(MailGroup.user_id == current_user.id)
        .all()
    ]
    return {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "user": {"id": current_user.id, "email": current_user.email},
        "preferences": {
            "important_senders": prefs.important_senders,
            "important_topics": prefs.important_topics,
            "followup_stale_days": prefs.followup_stale_days,
            "learn_from_feedback": prefs.learn_from_feedback,
            "ai_processing_enabled": prefs.ai_processing_enabled,
            "theme": prefs.theme,
            "workspace_settings": prefs.workspace_settings,
        },
        "accounts": accounts,
        "groups": groups,
        "resources": resources,
    }


@router.delete(
    "/privacy/learning-history", response_model=PrivacyLearningClearResponse
)
def clear_learning_history(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PrivacyLearningClearResponse:
    """Clear user priority overrides/feedback and learned sender/topic preferences."""
    prefs = ensure_default_preferences(db, current_user.id)
    prefs.important_senders = []
    prefs.important_topics = []
    prefs.updated_at = datetime.now(timezone.utc)

    cleared = 0
    for msg in db.query(Message).filter(Message.user_id == current_user.id).all():
        analysis = parse_analysis(msg.ai_analysis)
        if analysis and (analysis.is_user_overridden or analysis.user_feedback):
            data = analysis.model_dump()
            data["is_user_overridden"] = False
            data["user_feedback"] = None
            normalized = parse_analysis(data)
            if normalized:
                msg.ai_analysis = normalized.model_dump()
                cleared += 1

    db.commit()
    return PrivacyLearningClearResponse(
        status="cleared", cleared_overrides_count=cleared
    )
