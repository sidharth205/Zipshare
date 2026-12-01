import hashlib
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.config import settings
from app.db import get_db
from app.models import FileRecord, User
from app.s3_service import build_object_key, delete_object_from_s3, upload_bytes_to_s3

router = APIRouter(prefix="/api/files", tags=["files"])

ALLOWED_EXTENSIONS = {
    ".txt",
    ".pdf",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".csv",
    ".json",
    ".zip",
}

ALLOWED_CONTENT_TYPES = {
    "text/plain",
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/webp",
    "text/csv",
    "application/json",
    "application/zip",
    "application/x-zip-compressed",
    "application/octet-stream",
}


class FileItemResponse(BaseModel):
    id: str
    original_name: str
    content_type: str
    size_bytes: int
    sha256_checksum: str
    created_at: datetime


def _clean_filename(raw_name: Optional[str]) -> str:
    if not raw_name or "/" in raw_name or "\\" in raw_name or ".." in raw_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid file name.",
        )
    cleaned = Path(raw_name).name.strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File name is required.",
        )
    return cleaned


def _validate_file_meta(filename: str, content_type: Optional[str], size_bytes: int) -> str:
    if size_bytes <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Empty files are not allowed.",
        )
    if size_bytes > settings.max_upload_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds maximum allowed size of {settings.max_upload_bytes} bytes.",
        )

    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"File extension '{ext or 'none'}' is not allowed.",
        )

    detected_type = (content_type or "application/octet-stream").split(";")[0].strip().lower()
    if detected_type not in ALLOWED_CONTENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Content type '{detected_type}' is not allowed.",
        )

    return detected_type


@router.post("", response_model=FileItemResponse, status_code=status.HTTP_201_CREATED)
async def upload_file(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    filename = _clean_filename(file.filename)
    data = await file.read()
    detected_type = _validate_file_meta(filename, file.content_type, len(data))

    checksum = hashlib.sha256(data).hexdigest()
    object_key = build_object_key()

    try:
        upload_bytes_to_s3(data=data, content_type=detected_type, object_key=object_key)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to upload file to S3.",
        ) from exc

    record = FileRecord(
        owner_id=current_user.id,
        original_name=filename,
        object_key=object_key,
        content_type=detected_type,
        size_bytes=len(data),
        sha256_checksum=checksum,
    )
    db.add(record)
    db.commit()
    db.refresh(record)

    return FileItemResponse(
        id=str(record.id),
        original_name=record.original_name,
        content_type=record.content_type,
        size_bytes=record.size_bytes,
        sha256_checksum=record.sha256_checksum,
        created_at=record.created_at,
    )


@router.get("", response_model=list[FileItemResponse])
def list_my_files(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(FileRecord)
        .filter(
            FileRecord.owner_id == current_user.id,
            FileRecord.deleted_at.is_(None),
        )
        .order_by(FileRecord.created_at.desc())
        .all()
    )
    return [
        FileItemResponse(
            id=str(row.id),
            original_name=row.original_name,
            content_type=row.content_type,
            size_bytes=row.size_bytes,
            sha256_checksum=row.sha256_checksum,
            created_at=row.created_at,
        )
        for row in rows
    ]


@router.delete("/{file_id}", status_code=status.HTTP_200_OK)
def delete_my_file(
    file_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    record = (
        db.query(FileRecord)
        .filter(
            FileRecord.id == file_id,
            FileRecord.deleted_at.is_(None),
        )
        .first()
    )
    if not record:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="File not found.",
        )
    if record.owner_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not own this file.",
        )

    try:
        delete_object_from_s3(record.object_key)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to delete file from S3; record preserved.",
        ) from exc

    record.deleted_at = datetime.now(timezone.utc)
    db.commit()

    return {"status": "deleted", "file_id": str(record.id)}