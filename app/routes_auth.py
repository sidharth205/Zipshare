from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from app.auth import (
    clear_session_cookie,
    get_current_user,
    get_optional_current_user,
    hash_password,
    normalize_email,
    set_session_cookie,
    verify_password,
)
from app.db import get_db
from app.models import User
from app.security_audit import get_direct_client_ip, rate_limiter, record_audit_event

router = APIRouter(prefix="/auth", tags=["auth"])


class AuthPayload(BaseModel):
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=8, max_length=72)

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        cleaned = normalize_email(value)
        if "@" not in cleaned or "." not in cleaned.split("@")[-1]:
            raise ValueError("Enter a valid email address.")
        return cleaned


class AuthUserResponse(BaseModel):
    id: str
    email: str


@router.post("/register", response_model=AuthUserResponse, status_code=status.HTTP_201_CREATED)
def register(
    payload: AuthPayload,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    ip = get_direct_client_ip(request) or "unknown"
    rate_limiter.check(f"auth:register:{ip}", max_requests=10, window_seconds=60)

    existing = db.query(User).filter(User.email == payload.email).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    user = User(
        email=payload.email,
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    set_session_cookie(response, user.id)
    record_audit_event(db, user.id, "auth.register", request, target_label=user.email)
    return AuthUserResponse(id=str(user.id), email=user.email)


@router.post("/login", response_model=AuthUserResponse)
def login(
    payload: AuthPayload,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    ip = get_direct_client_ip(request) or "unknown"
    rate_limiter.check(f"auth:login:{ip}", max_requests=10, window_seconds=60)

    user = db.query(User).filter(User.email == payload.email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    set_session_cookie(response, user.id)
    record_audit_event(db, user.id, "auth.login", request, target_label=user.email)
    return AuthUserResponse(id=str(user.id), email=user.email)


@router.post("/logout")
def logout(response: Response):
    clear_session_cookie(response)
    return {"status": "logged_out"}


@router.get("/me")
def me(user: User | None = Depends(get_optional_current_user)):
    if not user:
        return {"authenticated": False, "user": None}
    return {
        "authenticated": True,
        "user": {"id": str(user.id), "email": user.email},
    }


@router.get("/protected-check")
def protected_check(user: User = Depends(get_current_user)):
    return {"authenticated": True, "user_id": str(user.id), "email": user.email}