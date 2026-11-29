"""Multi-user Resource Hub endpoints for saving, filtering, and flagging items."""

from datetime import datetime, timezone
from typing import Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import or_
from sqlalchemy.orm import Session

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

router = APIRouter(prefix="/resources", tags=["Resource Hub"])


def _resource_to_out(item: ResourceItem) -> ResourceOut:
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
        created_at=item.created_at,
    )


@router.get("", response_model=list[ResourceOut])
def list_resources(
    resource_type: Optional[ResourceType] = Query(default=None),
    collection: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None),
    important_only: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ResourceOut]:
    """List Resource Hub items owned by current_user."""
    query = db.query(ResourceItem).filter(ResourceItem.user_id == current_user.id)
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
    items = query.order_by(ResourceItem.created_at.desc()).all()
    return [_resource_to_out(i) for i in items]


@router.get("/collections", response_model=list[ResourceCollectionOut])
def list_resource_collections(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ResourceCollectionOut]:
    """Return collections with item counts for current_user."""
    items = (
        db.query(ResourceItem)
        .filter(ResourceItem.user_id == current_user.id)
        .all()
    )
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
