import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.db import get_db
from app.models import DownloadEvent, FileRecord, ShareLink, User

router = APIRouter(tags=["analytics"])


class AnalyticsSummaryResponse(BaseModel):
    total_files: int
    total_shares: int
    active_shares: int
    total_downloads: int
    blocked_attempts: int


class DownloadLogItem(BaseModel):
    event_id: str
    share_id: str
    file_id: str
    filename: str
    custom_filename: Optional[str]
    allowed: bool
    reason: str
    client_label: str
    client_ip: Optional[str]
    user_agent: Optional[str]
    created_at: datetime


class DailyTrendPoint(BaseModel):
    date: str
    allowed_count: int
    blocked_count: int


class AnalyticsOverviewResponse(BaseModel):
    summary: AnalyticsSummaryResponse
    daily_series: list[DailyTrendPoint]
    events: list[DownloadLogItem]


def _describe_client(ua: Optional[str]) -> str:
    if not ua:
        return "Unknown client"
    os_name = "Unknown OS"
    if re.search(r"windows", ua, re.I):
        os_name = "Windows"
    elif re.search(r"mac os x|macintosh", ua, re.I):
        os_name = "macOS"
    elif re.search(r"android", ua, re.I):
        os_name = "Android"
    elif re.search(r"iphone|ipad|ios", ua, re.I):
        os_name = "iOS"
    elif re.search(r"linux", ua, re.I):
        os_name = "Linux"

    browser = "Browser / HTTP client"
    if re.search(r"edg/", ua, re.I):
        browser = "Edge"
    elif re.search(r"opr/|opera", ua, re.I):
        browser = "Opera"
    elif re.search(r"chrome/|crios", ua, re.I):
        browser = "Chrome"
    elif re.search(r"firefox/|fxios", ua, re.I):
        browser = "Firefox"
    elif re.search(r"safari/", ua, re.I) and not re.search(r"chrome", ua, re.I):
        browser = "Safari"
    elif re.search(r"curl", ua, re.I):
        browser = "cURL"
    elif re.search(r"python", ua, re.I):
        browser = "Python client"

    return f"{browser} on {os_name}"


@router.get("/api/analytics", response_model=AnalyticsOverviewResponse)
def get_owner_analytics(
    limit: int = Query(default=200, ge=1, le=500),
    file_id: Optional[UUID] = Query(default=None),
    share_id: Optional[UUID] = Query(default=None),
    allowed: Optional[bool] = Query(default=None),
    days: int = Query(default=14, ge=1, le=90),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(days=days)

    files = (
        db.query(FileRecord)
        .filter(FileRecord.owner_id == current_user.id, FileRecord.deleted_at.is_(None))
        .all()
    )
    shares = (
        db.query(ShareLink)
        .filter(ShareLink.owner_id == current_user.id)
        .all()
    )

    total_downloads = sum(s.downloads_count for s in shares)
    active_shares = sum(
        1
        for s in shares
        if s.revoked_at is None
        and s.expires_at > now
        and (s.max_downloads is None or s.downloads_count < s.max_downloads)
    )

    query = (
        db.query(DownloadEvent, ShareLink, FileRecord)
        .join(ShareLink, DownloadEvent.share_id == ShareLink.id)
        .join(FileRecord, ShareLink.file_id == FileRecord.id)
        .filter(
            ShareLink.owner_id == current_user.id,
            DownloadEvent.occurred_at >= cutoff,
        )
    )
    if file_id is not None:
        query = query.filter(FileRecord.id == file_id)
    if share_id is not None:
        query = query.filter(ShareLink.id == share_id)
    if allowed is not None:
        query = query.filter(DownloadEvent.allowed == allowed)

    rows = (
        query.order_by(DownloadEvent.occurred_at.desc())
        .limit(limit)
        .all()
    )

    blocked_attempts = sum(1 for ev, _, _ in rows if not ev.allowed)

    buckets: dict[str, dict[str, int]] = defaultdict(lambda: {"allowed": 0, "blocked": 0})
    for day_offset in range(days):
        day_str = (cutoff + timedelta(days=day_offset + 1)).strftime("%Y-%m-%d")
        buckets[day_str]  # initialize key

    events_out: list[DownloadLogItem] = []
    for ev, sh, fl in rows:
        day_key = ev.occurred_at.astimezone(timezone.utc).strftime("%Y-%m-%d")
        if ev.allowed:
            buckets[day_key]["allowed"] += 1
        else:
            buckets[day_key]["blocked"] += 1

        events_out.append(
            DownloadLogItem(
                event_id=str(ev.id),
                share_id=str(sh.id),
                file_id=str(fl.id),
                filename=fl.original_name,
                custom_filename=sh.custom_filename,
                allowed=ev.allowed,
                reason=ev.reason,
                client_label=_describe_client(ev.user_agent),
                client_ip=ev.client_ip,
                user_agent=ev.user_agent,
                created_at=ev.occurred_at,
            )
        )

    daily_series = [
        DailyTrendPoint(
            date=d,
            allowed_count=counts["allowed"],
            blocked_count=counts["blocked"],
        )
        for d, counts in sorted(buckets.items())
    ]

    return AnalyticsOverviewResponse(
        summary=AnalyticsSummaryResponse(
            total_files=len(files),
            total_shares=len(shares),
            active_shares=active_shares,
            total_downloads=total_downloads,
            blocked_attempts=blocked_attempts,
        ),
        daily_series=daily_series,
        events=events_out,
    )