from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.db import get_db
from app.models import AuditLog, User

router = APIRouter(tags=["audit"])


class AuditLogItem(BaseModel):
    id: str
    action: str
    target_label: Optional[str]
    detail: Optional[str]
    client_ip: Optional[str]
    occurred_at: datetime


@router.get("/api/audit-logs", response_model=list[AuditLogItem])
def list_owner_audit_logs(
    limit: int = Query(default=50, ge=1, le=200),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(AuditLog)
        .filter(AuditLog.user_id == current_user.id)
        .order_by(AuditLog.occurred_at.desc())
        .limit(limit)
        .all()
    )
    return [
        AuditLogItem(
            id=str(r.id),
            action=r.action,
            target_label=r.target_label,
            detail=r.detail,
            client_ip=r.client_ip,
            occurred_at=r.occurred_at,
        )
        for r in rows
    ]