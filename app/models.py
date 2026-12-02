import uuid
from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship

from app.db import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    email = Column(String(255), unique=True, nullable=False, index=True)
    password_hash = Column(String(255), nullable=False)
    created_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)

    files = relationship("FileRecord", back_populates="owner", cascade="all, delete-orphan")
    shares = relationship("ShareLink", back_populates="owner", cascade="all, delete-orphan")


class FileRecord(Base):
    __tablename__ = "files"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    original_name = Column(String(255), nullable=False)
    object_key = Column(String(512), unique=True, nullable=False, index=True)
    content_type = Column(String(128), nullable=False)
    size_bytes = Column(Integer, nullable=False)
    sha256_checksum = Column(String(64), nullable=False)
    created_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)
    deleted_at = Column(DateTime(timezone=True), nullable=True)

    owner = relationship("User", back_populates="files")
    shares = relationship("ShareLink", back_populates="file", cascade="all, delete-orphan")


class ShareLink(Base):
    __tablename__ = "shares"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    file_id = Column(UUID(as_uuid=True), ForeignKey("files.id", ondelete="CASCADE"), nullable=False, index=True)
    owner_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = Column(String(128), unique=True, nullable=False, index=True)
    custom_filename = Column(String(255), nullable=True)
    note = Column(Text, nullable=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    max_downloads = Column(Integer, nullable=True)  # None = unlimited within expiry
    downloads_count = Column(Integer, default=0, nullable=False)
    password_hash = Column(String(255), nullable=True)
    revoked_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)

    file = relationship("FileRecord", back_populates="shares")
    owner = relationship("User", back_populates="shares")
    download_events = relationship("DownloadEvent", back_populates="share", cascade="all, delete-orphan")


class DownloadEvent(Base):
    __tablename__ = "download_events"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    share_id = Column(UUID(as_uuid=True), ForeignKey("shares.id", ondelete="CASCADE"), nullable=False, index=True)
    occurred_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)
    allowed = Column(Boolean, nullable=False)
    reason = Column(String(64), nullable=False)  # e.g., "authorized", "expired", "revoked", "limit_reached", "invalid_password"
    user_agent = Column(Text, nullable=True)
    client_ip = Column(String(64), nullable=True)

    share = relationship("ShareLink", back_populates="download_events")
class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    action = Column(String(64), nullable=False)
    target_label = Column(String(255), nullable=True)
    detail = Column(String(500), nullable=True)
    client_ip = Column(String(64), nullable=True)
    occurred_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)