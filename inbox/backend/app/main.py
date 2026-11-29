"""FastAPI application entrypoint, schema initialization, CORS, and routers."""

from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import (
    Base,
    apply_schema_upgrades,
    check_database_health,
    engine,
    get_db,
)
from app.routers import (
    ai,
    auth,
    drafts,
    followups,
    groups,
    inbox,
    resources,
    users,
    workspace,
)

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
    """Ensure database tables and schema upgrades exist on startup."""
    Base.metadata.create_all(bind=engine)
    apply_schema_upgrades(engine)
    yield


app = FastAPI(
    title="Inbox Lens API",
    description="AI-powered unified email intelligence and management backend.",
    version="1.0.0",
    lifespan=lifespan,
)

cors_kwargs: dict = {
    "allow_origins": settings.cors_origins,
    "allow_credentials": True,
    "allow_methods": ["*"],
    "allow_headers": ["*"],
}
if settings.APP_ENV == "development":
    cors_kwargs["allow_origin_regex"] = r"http://(localhost|127\.0\.0\.1)(:\d+)?"

app.add_middleware(CORSMiddleware, **cors_kwargs)

app.include_router(inbox.router, prefix="/api")
app.include_router(ai.router, prefix="/api/ai")
app.include_router(drafts.router, prefix="/api/drafts")
app.include_router(followups.router, prefix="/api")
app.include_router(groups.router, prefix="/api")
app.include_router(resources.router, prefix="/api")
app.include_router(users.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(workspace.router, prefix="/api")


@app.get("/health", tags=["Health"])
def health_check(db: Session = Depends(get_db)) -> dict[str, str]:
    """Liveness and database connectivity probe endpoint."""
    db_status = check_database_health(db)
    return {
        "status": "ok",
        "service": "Inbox Lens Backend",
        **db_status,
    }
