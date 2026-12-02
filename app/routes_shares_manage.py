from datetime import datetime, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth import get_current_user, hash_password
from app.db import get_db
from app.models import FileRecord, ShareLink, User
from app.security_audit import record_audit_event

router = APIRouter(tags=["shares-manage"])


class ShareSummaryOut(BaseModel):
    id: str
    file_id: str
    filename: str
    expires_at: datetime
    max_downloads: Optional[int]
    downloads_count: int
    password_protected: bool
    custom_filename: Optional[str]
    note: Optional[str]
    revoked_at: Optional[datetime]
    created_at: datetime


class ShareUpdateRequest(BaseModel):
    expires_at: Optional[datetime] = None
    max_downloads: Optional[int] = Field(default=None, ge=1, le=10000)
    unlimited_downloads: Optional[bool] = None
    password: Optional[str] = Field(default=None, min_length=4, max_length=72)
    clear_password: bool = False
    custom_filename: Optional[str] = Field(default=None, max_length=255)
    note: Optional[str] = Field(default=None, max_length=500)
    revoked: Optional[bool] = None


def _to_summary(sh: ShareLink, filename: str) -> ShareSummaryOut:
    return ShareSummaryOut(
        id=str(sh.id),
        file_id=str(sh.file_id),
        filename=filename,
        expires_at=sh.expires_at,
        max_downloads=sh.max_downloads,
        downloads_count=sh.downloads_count,
        password_protected=bool(sh.password_hash),
        custom_filename=sh.custom_filename,
        note=sh.note,
        revoked_at=sh.revoked_at,
        created_at=sh.created_at,
    )


@router.get("/api/shares", response_model=list[ShareSummaryOut])
def list_all_user_shares(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(ShareLink, FileRecord)
        .join(FileRecord, ShareLink.file_id == FileRecord.id)
        .filter(ShareLink.owner_id == current_user.id)
        .order_by(ShareLink.created_at.desc())
        .all()
    )
    return [_to_summary(sh, fl.original_name) for sh, fl in rows]


@router.patch("/api/shares/{share_id}", response_model=ShareSummaryOut)
def update_user_share(
    share_id: UUID,
    payload: ShareUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    row = (
        db.query(ShareLink, FileRecord)
        .join(FileRecord, ShareLink.file_id == FileRecord.id)
        .filter(ShareLink.id == share_id, ShareLink.owner_id == current_user.id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Share link not found.")

    sh, fl = row
    now = datetime.now(timezone.utc)

    if payload.expires_at is not None:
        exp = payload.expires_at
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if exp <= now:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Expiration must be in the future.")
        sh.expires_at = exp

    if payload.unlimited_downloads is True:
        sh.max_downloads = None
    elif payload.max_downloads is not None:
        sh.max_downloads = payload.max_downloads

    if payload.clear_password:
        sh.password_hash = None
    elif payload.password is not None and payload.password != "":
        sh.password_hash = hash_password(payload.password)

    if payload.custom_filename is not None:
        cleaned = payload.custom_filename.strip()
        sh.custom_filename = cleaned or None

    if payload.note is not None:
        cleaned_note = payload.note.strip()
        sh.note = cleaned_note or None

    if payload.revoked is True:
        sh.revoked_at = sh.revoked_at or now
    elif payload.revoked is False:
        sh.revoked_at = None

    db.commit()
    db.refresh(sh)

    action_name = (
        "share.revoked"
        if payload.revoked is True
        else ("share.reopened" if payload.revoked is False else "share.updated")
    )
    record_audit_event(
        db,
        current_user.id,
        action_name,
        request,
        target_label=fl.original_name,
        detail=f"share_id={sh.id}",
    )
    return _to_summary(sh, fl.original_name)