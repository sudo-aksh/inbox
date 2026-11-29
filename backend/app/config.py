"""Application configuration via environment variables."""

from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed runtime configuration loaded from environment and .env file."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    DATABASE_URL: str = "sqlite:///./inboxlens.db"
    LLM_PROVIDER: str = "gemini"
    GEMINI_API_KEY: str = ""
    OPENAI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-3.5-flash-lite"
    OPENAI_MODEL: str = "gpt-4o-mini"
    LLM_TIMEOUT_SECONDS: float = 15.0

    APP_ENV: str = "development"
    FRONTEND_URL: str = "http://localhost:5173"
    AUTH_SECRET_KEY: str = "inbox-lens-dev-secret-change-in-production"
    AUTH_TOKEN_EXPIRE_HOURS: int = 24
    EMAIL_CHECK_DELIVERABILITY: bool = True
    ALLOW_PASSWORD_REGISTRATION: bool = False

    TOKEN_ENCRYPTION_KEY: str = ""
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    GOOGLE_REDIRECT_URI: str = "http://localhost:8000/api/auth/gmail/callback"
    GOOGLE_LOGIN_REDIRECT_URI: str = ""
    MICROSOFT_CLIENT_ID: str = ""
    MICROSOFT_CLIENT_SECRET: str = ""
    MICROSOFT_REDIRECT_URI: str = "http://localhost:8000/api/auth/outlook/callback"

    @property
    def google_login_redirect_uri(self) -> str:
        """Redirect URI for Google Sign-In, defaulting to GOOGLE_REDIRECT_URI so existing OAuth clients work."""
        return self.GOOGLE_LOGIN_REDIRECT_URI.strip() or self.GOOGLE_REDIRECT_URI.strip()

    @property
    def normalized_database_url(self) -> str:
        """Normalize postgres:// and postgresql:// URLs to use installed psycopg2 driver."""
        url = self.DATABASE_URL.strip()
        if url.startswith("postgres://"):
            return "postgresql+psycopg2://" + url[len("postgres://") :]
        if url.startswith("postgresql://"):
            return "postgresql+psycopg2://" + url[len("postgresql://") :]
        return url

    @property
    def cors_origins(self) -> list[str]:
        """Deduplicated list of allowed CORS origins."""
        origins = [
            self.FRONTEND_URL.rstrip("/"),
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:3000",
        ]
        return list(dict.fromkeys(o for o in origins if o))


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
