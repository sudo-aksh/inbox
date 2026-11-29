"""Multi-user Resource Hub endpoints for saving, filtering, and flagging items."""

from datetime import datetime, timezone
from typing import Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.database import get_db
from app.models import Message, ResourceItem, User
from app.routers.users import get_current_user
from app.schemas import (
    ResourceCollectionOut,
    ResourceCreateRequest,
    ResourceOut,
    ResourceType,
    ResourceUpdateRequest,
)
from app.services.oauth_service import download_gmail_attachment
from app.services.resource_service import extract_resources_for_messages

router = APIRouter(prefix="/resources", tags=["Resource Hub"])


def _ensure_email_resources_backfilled(db: Session, user_id: str) -> None:
    """Populate Resource Hub from existing synced emails if none have been extracted yet."""
    has_extracted = (
        db.query(ResourceItem.id)
        .filter(ResourceItem.user_id == user_id, ResourceItem.message_id.isnot(None))
        .first()
        is not None
    )
    if has_extracted:
        return
    messages = (
        db.query(Message)
        .filter(
            Message.user_id == user_id,
            Message.is_deleted.is_(False),
            Message.is_draft.is_(False),
            Message.is_spam.is_(False),
        )
        .order_by(Message.received_at.desc())
        .all()
    )
    extract_resources_for_messages(db, user_id, messages, commit=True)


def _resource_to_out(item: ResourceItem, thread_id: Optional[str] = None) -> ResourceOut:
    return ResourceOut(
        id=item.id,
        title=item.title,
        resource_type=item.resource_type,
        collection=item.collection,
        source_name=item.source_name,
        meta_text=item.meta_text,
        url=item.url,
        is_important=item.is_important,
        message_id=item.message_id,
        thread_id=thread_id,
        created_at=item.created_at,
    )


def _resources_to_out(db: Session, items: list[ResourceItem]) -> list[ResourceOut]:
    msg_ids = [i.message_id for i in items if i.message_id]
    thread_map: dict[str, str] = {}
    if msg_ids:
        rows = db.query(Message.id, Message.thread_id).filter(Message.id.in_(msg_ids)).all()
        thread_map = {mid: tid for mid, tid in rows}
    return [_resource_to_out(i, thread_map.get(i.message_id) if i.message_id else None) for i in items]


def _active_resources_query(db: Session, user_id: str):
    """Return ResourceItem query excluding items tied to deleted messages."""
    deleted_msg_subq = db.query(Message.id).filter(
        Message.user_id == user_id, Message.is_deleted.is_(True)
    )
    return db.query(ResourceItem).filter(
        ResourceItem.user_id == user_id,
        or_(
            ResourceItem.message_id.is_(None),
            ~ResourceItem.message_id.in_(deleted_msg_subq),
        ),
    )


@router.get("", response_model=list[ResourceOut])
def list_resources(
    resource_type: Optional[ResourceType] = Query(default=None),
    collection: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    important_only: bool = Query(default=False),
    limit: Optional[int] = Query(default=None, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ResourceOut]:
    """List Resource Hub items owned by current_user."""
    _ensure_email_resources_backfilled(db, current_user.id)
    query = _active_resources_query(db, current_user.id)
    if resource_type is not None:
        query = query.filter(ResourceItem.resource_type == resource_type)
    if collection and collection != "All items":
        query = query.filter(ResourceItem.collection == collection)
    if important_only:
        query = query.filter(ResourceItem.is_important.is_(True))
    if search and search.strip():
        pat = f"%{search.strip()}%"
        query = query.filter(
            or_(
                ResourceItem.title.ilike(pat),
                ResourceItem.source_name.ilike(pat),
                ResourceItem.collection.ilike(pat),
            )
        )
    ordered = query.order_by(ResourceItem.created_at.desc())
    if offset:
        ordered = ordered.offset(offset)
    if limit is not None:
        ordered = ordered.limit(limit)
    items = ordered.all()
    return _resources_to_out(db, items)


@router.get("/collections", response_model=list[ResourceCollectionOut])
def list_resource_collections(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ResourceCollectionOut]:
    """Return collections with item counts for current_user."""
    _ensure_email_resources_backfilled(db, current_user.id)
    items = _active_resources_query(db, current_user.id).all()
    counts: dict[str, int] = {}
    for item in items:
        counts[item.collection] = counts.get(item.collection, 0) + 1
    out = [ResourceCollectionOut(name="All items", count=len(items))]
    for name in sorted(counts.keys()):
        out.append(ResourceCollectionOut(name=name, count=counts[name]))
    return out


@router.post("", response_model=ResourceOut, status_code=status.HTTP_201_CREATED)
def create_resource(
    payload: ResourceCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResourceOut:
    """Save a new link, PDF, or document to current_user's Resource Hub."""
    if payload.message_id:
        msg = (
            db.query(Message)
            .filter(
                Message.id == payload.message_id,
                Message.user_id == current_user.id,
            )
            .first()
        )
        if not msg:
            raise HTTPException(status_code=404, detail="Referenced message not found")

    item = ResourceItem(
        id=f"res_{uuid4().hex[:10]}",
        user_id=current_user.id,
        title=payload.title.strip(),
        resource_type=payload.resource_type,
        collection=payload.collection.strip(),
        source_name=payload.source_name.strip(),
        meta_text=payload.meta_text.strip() or payload.resource_type,
        url=payload.url,
        is_important=payload.is_important,
        message_id=payload.message_id,
        created_at=datetime.now(timezone.utc),
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return _resource_to_out(item)


@router.get("/{resource_id}/file")
def open_resource_file(
    resource_id: str,
    download: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Stream or download the attachment backing an email-extracted Resource Hub item."""
    item = (
        db.query(ResourceItem)
        .filter(ResourceItem.id == resource_id, ResourceItem.user_id == current_user.id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Resource not found")
    if not item.message_id:
        raise HTTPException(status_code=400, detail="Resource has no linked email attachment")

    msg = (
        db.query(Message)
        .options(joinedload(Message.account))
        .filter(Message.id == item.message_id, Message.user_id == current_user.id)
        .first()
    )
    if not msg:
        raise HTTPException(status_code=404, detail="Source email not found")

    attachments = msg.attachments or []
    match_idx: Optional[int] = None
    match_att: Optional[dict] = None
    for idx, att in enumerate(attachments):
        if str(att.get("filename") or "").strip() == item.title.strip():
            match_idx = idx
            match_att = att
            break

    filename = str((match_att or {}).get("filename") or item.title)
    content_type = str((match_att or {}).get("content_type") or "application/octet-stream")
    attachment_id = (match_att or {}).get("attachment_id")

    try:
        raw_bytes, resolved_name, resolved_type = download_gmail_attachment(
            db=db,
            account=msg.account,
            msg=msg,
            filename=filename,
            content_type=content_type,
            attachment_id=attachment_id,
            attachment_index=match_idx,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    safe_name = resolved_name.replace('"', "").replace("\n", " ").replace("\r", " ")
    disposition = "attachment" if download else "inline"
    return Response(
        content=raw_bytes,
        media_type=resolved_type,
        headers={"Content-Disposition": f'{disposition}; filename="{safe_name}"'},
    )


@router.patch("/{resource_id}", response_model=ResourceOut)
def update_resource(
    resource_id: str,
    payload: ResourceUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ResourceOut:
    """Toggle importance or update title/collection/url of a saved resource."""
    item = (
        db.query(ResourceItem)
        .filter(
            ResourceItem.id == resource_id,
            ResourceItem.user_id == current_user.id,
        )
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Resource not found")

    if payload.title is not None:
        item.title = payload.title.strip()
    if payload.collection is not None:
        item.collection = payload.collection.strip()
    if payload.is_important is not None:
        item.is_important = payload.is_important
    if payload.url is not None:
        item.url = payload.url

    db.commit()
    db.refresh(item)
    return _resource_to_out(item)


@router.delete("/{resource_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_resource(
    resource_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Delete a saved resource owned by current_user."""
    item = (
        db.query(ResourceItem)
        .filter(
            ResourceItem.id == resource_id,
            ResourceItem.user_id == current_user.id,
        )
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Resource not found")
    db.delete(item)
    db.commit()
