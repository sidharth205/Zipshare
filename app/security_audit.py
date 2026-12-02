import time
from collections import defaultdict, deque
from typing import Optional
from uuid import UUID

from fastapi import HTTPException, Request, status
from sqlalchemy.orm import Session

from app.models import AuditLog


class SlidingWindowRateLimiter:
    def __init__(self):
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str, max_requests: int, window_seconds: int) -> None:
        now = time.monotonic()
        q = self._buckets[key]
        while q and (now - q[0]) > window_seconds:
            q.popleft()
        if len(q) >= max_requests:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests. Please wait a moment and try again.",
            )
        q.append(now)


rate_limiter = SlidingWindowRateLimiter()


def get_direct_client_ip(request: Optional[Request]) -> Optional[str]:
    if not request or not request.client:
        return None
    if request.client.host in ("127.0.0.1", "::1"):
        forwarded = request.headers.get("x-forwarded-for")
        if forwarded:
            return forwarded.split(",")[0].strip()
    return request.client.host


def record_audit_event(
    db: Session,
    user_id: UUID,
    action: str,
    request: Optional[Request],
    target_label: Optional[str] = None,
    detail: Optional[str] = None,
) -> None:
    entry = AuditLog(
        user_id=user_id,
        action=action,
        target_label=target_label,
        detail=detail,
        client_ip=get_direct_client_ip(request),
    )
    db.add(entry)
    db.commit()