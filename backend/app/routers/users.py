"""Workspace user authentication (register, login, profile, logout) with Swagger Bearer support."""

from datetime import datetime, timezone
import secrets
from typing import Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models import User
from app.schemas import AuthTokenResponse, UserLoginRequest, UserOut, UserRegisterRequest
from app.services.auth_service import (
    create_access_token,
    decode_access_token,
    hash_password,
    validate_real_email,
    verify_password,
)
from app.services.preferences_service import ensure_default_preferences

router = APIRouter(tags=["User Auth"])
bearer_scheme = HTTPBearer(auto_error=False)


def user_to_out(user: User) -> UserOut:
    """Serialize User ORM object safely into UserOut."""
    return UserOut(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role_title=user.role_title,
        email_verified=user.email_verified,
        auth_provider=user.auth_provider,
        is_demo=user.is_demo,
        created_at=user.created_at,
    )


def find_or_create_google_user(
    db: Session,
    *,
    email: str,
    full_name: str,
    role_title: str = "Workspace Member",
) -> tuple[User, bool]:
    """Return an existing or newly created Google-verified workspace user."""
    normalized_email = email.strip().lower()
    user = db.query(User).filter(User.email == normalized_email).first()
    if user:
        changed = False
        if not user.email_verified:
            user.email_verified = True
            changed = True
        if full_name.strip() and not user.full_name.strip():
            user.full_name = full_name.strip()
            changed = True
        if changed:
            db.commit()
            db.refresh(user)
        return user, False

    user = User(
        id=f"usr_{uuid4().hex[:10]}",
        email=normalized_email,
        full_name=full_name.strip() or normalized_email.split("@")[0],
        role_title=role_title.strip() or "Workspace Member",
        password_hash=hash_password(secrets.token_urlsafe(32)),
        email_verified=True,
        auth_provider="google",
        is_demo=False,
        created_at=datetime.now(timezone.utc),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    ensure_default_preferences(db, user.id)
    return user, True


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    """Validate Bearer JWT token and return the authenticated User."""
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Bearer authorization token",
        )
    payload = decode_access_token(credentials.credentials.strip())
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
        )
    user = db.query(User).filter(User.id == payload.get("sub")).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found",
        )
    if not user.email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email address is not verified. Please sign in with Google.",
        )
    return user


@router.post(
    "/auth/register",
    response_model=AuthTokenResponse,
    status_code=status.HTTP_201_CREATED,
)
def register_user(
    payload: UserRegisterRequest, db: Session = Depends(get_db)
) -> AuthTokenResponse:
    """Register a new workspace user (disabled by default; Google Sign-In required)."""
    if not get_settings().ALLOW_PASSWORD_REGISTRATION:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Direct password registration is disabled. Please sign in with Google.",
        )
    try:
        normalized_email = validate_real_email(str(payload.email))
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Invalid or undeliverable email address: {exc}",
        ) from exc

    if db.query(User).filter(User.email == normalized_email).first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists",
        )

    user = User(
        id=f"usr_{uuid4().hex[:10]}",
        email=normalized_email,
        full_name=payload.full_name.strip(),
        role_title=payload.role_title.strip() or "Workspace Member",
        password_hash=hash_password(payload.password),
        email_verified=False,
        auth_provider="local",
        is_demo=False,
        created_at=datetime.now(timezone.utc),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    ensure_default_preferences(db, user.id)

    token = create_access_token(user.id, user.email)
    return AuthTokenResponse(access_token=token, user=user_to_out(user))


@router.post("/auth/login", response_model=AuthTokenResponse)
def login_user(
    payload: UserLoginRequest, db: Session = Depends(get_db)
) -> AuthTokenResponse:
    """Authenticate user with email & password and issue a signed JWT token."""
    normalized_email = str(payload.email).strip().lower()
    user = db.query(User).filter(User.email == normalized_email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if not user.email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email address is not verified. Please sign in with Google.",
        )

    token = create_access_token(user.id, user.email)
    return AuthTokenResponse(access_token=token, user=user_to_out(user))


@router.get("/auth/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)) -> UserOut:
    """Return the authenticated user's profile."""
    return user_to_out(current_user)


@router.post("/auth/logout")
def logout_user() -> dict[str, str]:
    """Acknowledge client sign-out (stateless JWT cleared on client)."""
    return {"status": "logged_out"}
