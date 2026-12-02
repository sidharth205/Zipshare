import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import update
from sqlalchemy.orm import Session

from app.auth import get_current_user, hash_password, verify_password
from app.db import get_db
from app.models import DownloadEvent, FileRecord, ShareLink, User
from app.s3_service import create_presigned_download_url, sanitize_filename
from app.security_audit import get_direct_client_ip, rate_limiter

router = APIRouter(tags=["shares"])

EXPIRY_DELTAS: dict[str, timedelta] = {
    "15m": timedelta(minutes=15),
    "1h": timedelta(hours=1),
    "24h": timedelta(hours=24),
    "7d": timedelta(days=7),
}

MAX_EXPIRY_DAYS = 30


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _resolve_expiry(
    now: datetime,
    expires_preset: Optional[str],
    expires_in_minutes: Optional[int],
    expires_at: Optional[datetime],
) -> datetime:
    max_allowed = now + timedelta(days=MAX_EXPIRY_DAYS)

    if expires_at is not None:
        target = expires_at if expires_at.tzinfo else expires_at.replace(tzinfo=timezone.utc)
        if target <= now + timedelta(seconds=30):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Expiration time must be at least 30 seconds in the future.",
            )
        if target > max_allowed:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Expiration cannot exceed {MAX_EXPIRY_DAYS} days.",
            )
        return target

    if expires_in_minutes is not None:
        target = now + timedelta(minutes=expires_in_minutes)
        if target > max_allowed:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Expiration cannot exceed {MAX_EXPIRY_DAYS} days.",
            )
        return target

    preset = expires_preset or "24h"
    if preset not in EXPIRY_DELTAS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid expiration preset.",
        )
    return now + EXPIRY_DELTAS[preset]


class CreateShareRequest(BaseModel):
    expires_preset: Optional[Literal["15m", "1h", "24h", "7d"]] = None
    expires_in_minutes: Optional[int] = Field(default=None, ge=1, le=MAX_EXPIRY_DAYS * 24 * 60)
    expires_at: Optional[datetime] = None

    unlimited_downloads: bool = False
    max_downloads: Optional[int] = Field(default=5, ge=1, le=10000)

    password: Optional[str] = Field(default=None, min_length=4, max_length=72)
    custom_filename: Optional[str] = Field(default=None, max_length=255)
    note: Optional[str] = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def validate_download_mode(self):
        if self.unlimited_downloads:
            self.max_downloads = None
        elif self.max_downloads is None:
            self.max_downloads = 5
        return self


class UpdateShareRequest(BaseModel):
    expires_in_minutes: Optional[int] = Field(default=None, ge=1, le=MAX_EXPIRY_DAYS * 24 * 60)
    expires_at: Optional[datetime] = None
    unlimited_downloads: Optional[bool] = None
    max_downloads: Optional[int] = Field(default=None, ge=1, le=10000)
    password: Optional[str] = Field(default=None, min_length=4, max_length=72)
    clear_password: bool = False
    custom_filename: Optional[str] = Field(default=None, max_length=255)
    note: Optional[str] = Field(default=None, max_length=500)


class ShareCreatedResponse(BaseModel):
    id: str
    file_id: str
    token: str
    share_url: str
    custom_filename: Optional[str]
    note: Optional[str]
    expires_at: datetime
    max_downloads: Optional[int]
    downloads_count: int
    password_protected: bool


class ShareSummaryResponse(BaseModel):
    id: str
    file_id: str
    custom_filename: Optional[str]
    note: Optional[str]
    expires_at: datetime
    max_downloads: Optional[int]
    downloads_count: int
    password_protected: bool
    revoked_at: Optional[datetime]
    created_at: datetime


class PublicShareInfoResponse(BaseModel):
    valid: bool
    reason: str
    filename: Optional[str] = None
    note: Optional[str] = None
    size_bytes: Optional[int] = None
    content_type: Optional[str] = None
    expires_at: Optional[datetime] = None
    remaining_downloads: Optional[int] = None
    password_required: bool = False


class DownloadShareRequest(BaseModel):
    password: Optional[str] = None


class PresignedDownloadResponse(BaseModel):
    download_url: str
    expires_in_seconds: int
    filename: str
    remaining_downloads: Optional[int]


def _get_share_by_token(db: Session, token: str) -> Optional[ShareLink]:
    cleaned = token.strip()
    if not cleaned:
        return None
    token_hash = _hash_token(cleaned)
    return (
        db.query(ShareLink)
        .join(FileRecord, ShareLink.file_id == FileRecord.id)
        .filter(
            ShareLink.token_hash == token_hash,
            FileRecord.deleted_at.is_(None),
        )
        .first()
    )


def _evaluate_share_state(share: ShareLink, now: datetime) -> tuple[bool, str]:
    if share.revoked_at is not None:
        return False, "revoked"
    if share.expires_at <= now:
        return False, "expired"
    if share.max_downloads is not None and share.downloads_count >= share.max_downloads:
        return False, "limit_reached"
    return True, "active"


def _effective_filename(share: ShareLink, file_row: FileRecord) -> str:
    if share.custom_filename and share.custom_filename.strip():
        return sanitize_filename(Path(share.custom_filename).name)
    return file_row.original_name


def _record_event(
    db: Session,
    share_id: uuid.UUID,
    allowed: bool,
    reason: str,
    user_agent: Optional[str],
    client_ip: Optional[str] = None,
) -> None:
    event = DownloadEvent(
        share_id=share_id,
        allowed=allowed,
        reason=reason,
        user_agent=(user_agent or "")[:300] or None,
        client_ip=client_ip,
    )
    db.add(event)


@router.post("/api/files/{file_id}/shares", response_model=ShareCreatedResponse, status_code=status.HTTP_201_CREATED)
def create_share_link(
    file_id: uuid.UUID,
    payload: CreateShareRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    file_row = (
        db.query(FileRecord)
        .filter(
            FileRecord.id == file_id,
            FileRecord.deleted_at.is_(None),
        )
        .first()
    )
    if not file_row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")
    if file_row.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not own this file.")

    now = _utc_now()
    expires_at = _resolve_expiry(now, payload.expires_preset, payload.expires_in_minutes, payload.expires_at)

    raw_token = secrets.token_urlsafe(24)
    token_hash = _hash_token(raw_token)
    pw_hash = hash_password(payload.password) if payload.password else None
    clean_custom_name = (
        sanitize_filename(Path(payload.custom_filename).name)
        if payload.custom_filename and payload.custom_filename.strip()
        else None
    )
    clean_note = payload.note.strip() if payload.note and payload.note.strip() else None

    share = ShareLink(
        file_id=file_row.id,
        owner_id=current_user.id,
        token_hash=token_hash,
        custom_filename=clean_custom_name,
        note=clean_note,
        expires_at=expires_at,
        max_downloads=payload.max_downloads,
        downloads_count=0,
        password_hash=pw_hash,
    )
    db.add(share)
    db.commit()
    db.refresh(share)

    base_url = str(request.base_url).rstrip("/")
    return ShareCreatedResponse(
        id=str(share.id),
        file_id=str(share.file_id),
        token=raw_token,
        share_url=f"{base_url}/s/{raw_token}",
        custom_filename=share.custom_filename,
        note=share.note,
        expires_at=share.expires_at,
        max_downloads=share.max_downloads,
        downloads_count=share.downloads_count,
        password_protected=bool(share.password_hash),
    )


@router.get("/api/files/{file_id}/shares", response_model=list[ShareSummaryResponse])
def list_file_shares(
    file_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    file_row = (
        db.query(FileRecord)
        .filter(
            FileRecord.id == file_id,
            FileRecord.deleted_at.is_(None),
        )
        .first()
    )
    if not file_row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")
    if file_row.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not own this file.")

    shares = (
        db.query(ShareLink)
        .filter(ShareLink.file_id == file_row.id)
        .order_by(ShareLink.created_at.desc())
        .all()
    )
    return [
        ShareSummaryResponse(
            id=str(s.id),
            file_id=str(s.file_id),
            custom_filename=s.custom_filename,
            note=s.note,
            expires_at=s.expires_at,
            max_downloads=s.max_downloads,
            downloads_count=s.downloads_count,
            password_protected=bool(s.password_hash),
            revoked_at=s.revoked_at,
            created_at=s.created_at,
        )
        for s in shares
    ]


@router.patch("/api/shares/{share_id}", response_model=ShareSummaryResponse)
def update_share(
    share_id: uuid.UUID,
    payload: UpdateShareRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    share = db.query(ShareLink).filter(ShareLink.id == share_id).first()
    if not share:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Share link not found.")
    if share.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not own this share link.")
    if share.revoked_at is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cannot edit a revoked share link.")

    now = _utc_now()
    if payload.expires_at is not None or payload.expires_in_minutes is not None:
        share.expires_at = _resolve_expiry(now, None, payload.expires_in_minutes, payload.expires_at)

    if payload.unlimited_downloads is True:
        share.max_downloads = None
    elif payload.max_downloads is not None:
        if payload.max_downloads < share.downloads_count:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"max_downloads cannot be less than current downloads ({share.downloads_count}).",
            )
        share.max_downloads = payload.max_downloads

    if payload.clear_password:
        share.password_hash = None
    elif payload.password:
        share.password_hash = hash_password(payload.password)

    if payload.custom_filename is not None:
        cleaned = payload.custom_filename.strip()
        share.custom_filename = sanitize_filename(Path(cleaned).name) if cleaned else None

    if payload.note is not None:
        cleaned_note = payload.note.strip()
        share.note = cleaned_note or None

    db.commit()
    db.refresh(share)

    return ShareSummaryResponse(
        id=str(share.id),
        file_id=str(share.file_id),
        custom_filename=share.custom_filename,
        note=share.note,
        expires_at=share.expires_at,
        max_downloads=share.max_downloads,
        downloads_count=share.downloads_count,
        password_protected=bool(share.password_hash),
        revoked_at=share.revoked_at,
        created_at=share.created_at,
    )


@router.delete("/api/shares/{share_id}")
def revoke_share(
    share_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    share = db.query(ShareLink).filter(ShareLink.id == share_id).first()
    if not share:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Share link not found.")
    if share.owner_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You do not own this share link.")

    if share.revoked_at is None:
        share.revoked_at = _utc_now()
        db.commit()

    return {"status": "revoked", "share_id": str(share.id), "revoked_at": share.revoked_at}


@router.get("/api/shares/{token}", response_model=PublicShareInfoResponse)
def get_public_share_info(token: str, db: Session = Depends(get_db)):
    share = _get_share_by_token(db, token)
    if not share:
        return PublicShareInfoResponse(valid=False, reason="not_found")

    now = _utc_now()
    is_active, reason = _evaluate_share_state(share, now)
    remaining = (
        max(0, share.max_downloads - share.downloads_count)
        if share.max_downloads is not None
        else None
    )

    if not is_active:
        return PublicShareInfoResponse(
            valid=False,
            reason=reason,
            expires_at=share.expires_at,
            remaining_downloads=remaining,
            password_required=bool(share.password_hash),
        )

    file_row = share.file
    return PublicShareInfoResponse(
        valid=True,
        reason="active",
        filename=_effective_filename(share, file_row),
        note=share.note,
        size_bytes=file_row.size_bytes,
        content_type=file_row.content_type,
        expires_at=share.expires_at,
        remaining_downloads=remaining,
        password_required=bool(share.password_hash),
    )


@router.post("/api/shares/{token}/download", response_model=PresignedDownloadResponse)
def request_share_download(
    token: str,
    payload: Optional[DownloadShareRequest] = None,
    request: Request = None,
    db: Session = Depends(get_db),
):
    ip = get_direct_client_ip(request)
    rate_limiter.check(f"dl:{ip or 'unknown'}:{token}", max_requests=15, window_seconds=60)

    share = _get_share_by_token(db, token)
    if not share:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Share link not found or invalid.")

    ua = request.headers.get("user-agent") if request else None
    now = _utc_now()

    if share.revoked_at is not None:
        _record_event(db, share.id, False, "revoked", ua, client_ip=ip)
        db.commit()
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="This share link has been revoked.")

    if share.expires_at <= now:
        _record_event(db, share.id, False, "expired", ua, client_ip=ip)
        db.commit()
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="This share link has expired.")

    if share.password_hash:
        rate_limiter.check(f"dl:pw:{ip or 'unknown'}:{token}", max_requests=8, window_seconds=60)
        provided_pw = payload.password if payload else None
        if not provided_pw or not verify_password(provided_pw, share.password_hash):
            _record_event(db, share.id, False, "invalid_password", ua, client_ip=ip)
            db.commit()
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or missing share password.")

    if share.max_downloads is not None:
        stmt = (
            update(ShareLink)
            .where(
                ShareLink.id == share.id,
                ShareLink.revoked_at.is_(None),
                ShareLink.expires_at > now,
                ShareLink.downloads_count < ShareLink.max_downloads,
            )
            .values(downloads_count=ShareLink.downloads_count + 1)
        )
        result = db.execute(stmt)
        if result.rowcount == 0:
            _record_event(db, share.id, False, "limit_reached", ua, client_ip=ip)
            db.commit()
            raise HTTPException(status_code=status.HTTP_410_GONE, detail="Download limit reached for this share link.")
    else:
        stmt = (
            update(ShareLink)
            .where(
                ShareLink.id == share.id,
                ShareLink.revoked_at.is_(None),
                ShareLink.expires_at > now,
            )
            .values(downloads_count=ShareLink.downloads_count + 1)
        )
        result = db.execute(stmt)
        if result.rowcount == 0:
            _record_event(db, share.id, False, "unavailable", ua, client_ip=ip)
            db.commit()
            raise HTTPException(status_code=status.HTTP_410_GONE, detail="This share link is no longer active.")

    file_row = share.file
    download_name = _effective_filename(share, file_row)
    presigned_url = create_presigned_download_url(
        object_key=file_row.object_key,
        download_filename=download_name,
    )
    _record_event(db, share.id, True, "authorized", ua, client_ip=ip)
    db.commit()
    db.refresh(share)

    remaining = (
        max(0, share.max_downloads - share.downloads_count)
        if share.max_downloads is not None
        else None
    )
    return PresignedDownloadResponse(
        download_url=presigned_url,
        expires_in_seconds=60,
        filename=download_name,
        remaining_downloads=remaining,
    )