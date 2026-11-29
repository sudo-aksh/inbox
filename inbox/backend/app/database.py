"""SQLAlchemy engine, session factory, schema upgrade helper, and DB dependency."""

from collections.abc import Generator
from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings

settings = get_settings()
db_url = settings.normalized_database_url


def build_engine(url: str) -> Engine:
    """Create a SQLAlchemy engine configured for PostgreSQL or SQLite."""
    engine_kwargs: dict = {"pool_pre_ping": True}
    if url.startswith("sqlite"):
        engine_kwargs["connect_args"] = {"check_same_thread": False}
    eng = create_engine(url, **engine_kwargs)

    if url.startswith("sqlite"):
        @event.listens_for(eng, "connect")
        def _enable_sqlite_foreign_keys(dbapi_conn, _connection_record) -> None:
            cursor = dbapi_conn.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return eng


engine = build_engine(db_url)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


class Base(DeclarativeBase):
    """Declarative base for all ORM models."""


def _sqlite_table_cols(conn, table_name: str) -> set[str]:
    return {
        row[1]
        for row in conn.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
    }


def _pg_table_cols(conn, table_name: str) -> set[str]:
    rows = conn.execute(
        text(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_schema = 'public' AND table_name = :tbl"
        ),
        {"tbl": table_name},
    ).fetchall()
    return {row[0] for row in rows}


def apply_schema_upgrades(eng: Engine) -> None:
    """Apply idempotent column additions & multi-user user_id columns across PostgreSQL & SQLite."""
    dialect = eng.dialect.name
    multi_user_tables = (
        "email_accounts",
        "mail_groups",
        "threads",
        "messages",
        "drafts",
        "follow_up_reminders",
        "resources",
        "user_preferences",
        "automation_rules",
    )

    with eng.begin() as conn:
        if dialect == "postgresql":
            pg_alters = [
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider VARCHAR(32) NOT NULL DEFAULT 'local'",
                "ALTER TABLE email_accounts ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT FALSE",
                "ALTER TABLE email_accounts ADD COLUMN IF NOT EXISTS intelligence_enabled BOOLEAN NOT NULL DEFAULT TRUE",
                "ALTER TABLE email_accounts ADD COLUMN IF NOT EXISTS is_paused BOOLEAN NOT NULL DEFAULT FALSE",
                "ALTER TABLE email_accounts ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMP WITH TIME ZONE",
                "ALTER TABLE messages ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb",
                "ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_spam BOOLEAN NOT NULL DEFAULT FALSE",
                "ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_starred BOOLEAN NOT NULL DEFAULT FALSE",
                "ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_sent BOOLEAN NOT NULL DEFAULT FALSE",
                "ALTER TABLE messages ADD COLUMN IF NOT EXISTS is_draft BOOLEAN NOT NULL DEFAULT FALSE",
                "ALTER TABLE messages ADD COLUMN IF NOT EXISTS gmail_category VARCHAR(32)",
                "ALTER TABLE messages ADD COLUMN IF NOT EXISTS snoozed_until TIMESTAMP WITH TIME ZONE",
                "ALTER TABLE messages ADD COLUMN IF NOT EXISTS recipient_role VARCHAR(32) NOT NULL DEFAULT 'Direct To'",
                "ALTER TABLE messages ADD COLUMN IF NOT EXISTS group_id VARCHAR(100) REFERENCES mail_groups(id) ON DELETE SET NULL",
                "ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS daily_briefing_enabled BOOLEAN NOT NULL DEFAULT TRUE",
                "ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS group_low_priority BOOLEAN NOT NULL DEFAULT TRUE",
                "ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS theme VARCHAR(20) NOT NULL DEFAULT 'light'",
                "ALTER TABLE user_preferences ADD COLUMN IF NOT EXISTS workspace_settings JSONB NOT NULL DEFAULT '{}'::jsonb",
            ]
            for stmt in pg_alters:
                conn.execute(text(stmt))

            for tbl in multi_user_tables:
                cols = _pg_table_cols(conn, tbl)
                if cols and "user_id" not in cols:
                    first_user = conn.execute(text("SELECT id FROM users ORDER BY created_at ASC LIMIT 1")).scalar()
                    if first_user:
                        conn.execute(
                            text(f"ALTER TABLE {tbl} ADD COLUMN user_id VARCHAR(100) REFERENCES users(id) ON DELETE CASCADE")
                        )
                        conn.execute(
                            text(f"UPDATE {tbl} SET user_id = :uid WHERE user_id IS NULL"),
                            {"uid": first_user},
                        )
                        conn.execute(text(f"ALTER TABLE {tbl} ALTER COLUMN user_id SET NOT NULL"))
                    else:
                        conn.execute(text(f"DELETE FROM {tbl}"))
                        conn.execute(
                            text(
                                f"ALTER TABLE {tbl} ADD COLUMN user_id VARCHAR(100) NOT NULL "
                                "REFERENCES users(id) ON DELETE CASCADE"
                            )
                        )
                    conn.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{tbl}_user_id ON {tbl}(user_id)"))

            # Ensure unique constraint on user_preferences.user_id if upgraded from single-tenant
            conn.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS uq_user_preferences_user_id "
                    "ON user_preferences(user_id)"
                )
            )
        elif dialect == "sqlite":
            user_cols = _sqlite_table_cols(conn, "users")
            if user_cols:
                if "email_verified" not in user_cols:
                    conn.execute(text("ALTER TABLE users ADD COLUMN email_verified BOOLEAN NOT NULL DEFAULT 0"))
                if "auth_provider" not in user_cols:
                    conn.execute(text("ALTER TABLE users ADD COLUMN auth_provider VARCHAR(32) NOT NULL DEFAULT 'local'"))

            acc_cols = _sqlite_table_cols(conn, "email_accounts")
            if acc_cols:
                if "is_primary" not in acc_cols:
                    conn.execute(text("ALTER TABLE email_accounts ADD COLUMN is_primary BOOLEAN NOT NULL DEFAULT 0"))
                if "intelligence_enabled" not in acc_cols:
                    conn.execute(text("ALTER TABLE email_accounts ADD COLUMN intelligence_enabled BOOLEAN NOT NULL DEFAULT 1"))
                if "is_paused" not in acc_cols:
                    conn.execute(text("ALTER TABLE email_accounts ADD COLUMN is_paused BOOLEAN NOT NULL DEFAULT 0"))
                if "last_synced_at" not in acc_cols:
                    conn.execute(text("ALTER TABLE email_accounts ADD COLUMN last_synced_at DATETIME"))

            msg_cols = _sqlite_table_cols(conn, "messages")
            if msg_cols:
                if "attachments" not in msg_cols:
                    conn.execute(text("ALTER TABLE messages ADD COLUMN attachments JSON NOT NULL DEFAULT '[]'"))
                if "is_spam" not in msg_cols:
                    conn.execute(text("ALTER TABLE messages ADD COLUMN is_spam BOOLEAN NOT NULL DEFAULT 0"))
                if "is_starred" not in msg_cols:
                    conn.execute(text("ALTER TABLE messages ADD COLUMN is_starred BOOLEAN NOT NULL DEFAULT 0"))
                if "is_sent" not in msg_cols:
                    conn.execute(text("ALTER TABLE messages ADD COLUMN is_sent BOOLEAN NOT NULL DEFAULT 0"))
                if "is_draft" not in msg_cols:
                    conn.execute(text("ALTER TABLE messages ADD COLUMN is_draft BOOLEAN NOT NULL DEFAULT 0"))
                if "gmail_category" not in msg_cols:
                    conn.execute(text("ALTER TABLE messages ADD COLUMN gmail_category VARCHAR(32)"))
                if "snoozed_until" not in msg_cols:
                    conn.execute(text("ALTER TABLE messages ADD COLUMN snoozed_until DATETIME"))
                if "recipient_role" not in msg_cols:
                    conn.execute(text("ALTER TABLE messages ADD COLUMN recipient_role VARCHAR(32) NOT NULL DEFAULT 'Direct To'"))
                if "group_id" not in msg_cols:
                    conn.execute(text("ALTER TABLE messages ADD COLUMN group_id VARCHAR(100)"))

            pref_cols = _sqlite_table_cols(conn, "user_preferences")
            if pref_cols:
                if "daily_briefing_enabled" not in pref_cols:
                    conn.execute(text("ALTER TABLE user_preferences ADD COLUMN daily_briefing_enabled BOOLEAN NOT NULL DEFAULT 1"))
                if "group_low_priority" not in pref_cols:
                    conn.execute(text("ALTER TABLE user_preferences ADD COLUMN group_low_priority BOOLEAN NOT NULL DEFAULT 1"))
                if "theme" not in pref_cols:
                    conn.execute(text("ALTER TABLE user_preferences ADD COLUMN theme VARCHAR(20) NOT NULL DEFAULT 'light'"))
                if "workspace_settings" not in pref_cols:
                    conn.execute(text("ALTER TABLE user_preferences ADD COLUMN workspace_settings JSON NOT NULL DEFAULT '{}'"))


def get_db() -> Generator[Session, None, None]:
    """Yield a database session per request and ensure cleanup."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_database_health(db: Session) -> dict[str, str]:
    """Verify database connectivity and return the active SQL dialect."""
    db.execute(text("SELECT 1"))
    dialect = db.bind.dialect.name if db.bind is not None else "unknown"
    return {"database": "ok", "dialect": dialect}
