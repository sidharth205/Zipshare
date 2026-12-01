import uuid
from fastapi import Depends, HTTPException, Request, Response, status
from itsdangerous import BadSignature, SignatureExpired, URLSafeTimedSerializer
from sqlalchemy.orm import Session
import bcrypt

from app.config import settings
from app.db import get_db
from app.models import User

SESSION_COOKIE_NAME = "zipshare_session"
SESSION_MAX_AGE_SECONDS = 60 * 60 * 24  # 24 hours

serializer = URLSafeTimedSerializer(secret_key=settings.secret_key, salt="zipshare-session")


def normalize_email(email: str) -> str:
    return email.strip().lower()


def hash_password(password: str) -> str:
    pw_bytes = password.encode("utf-8")
    if len(pw_bytes) > 72:
        raise ValueError("Password must be 72 bytes or fewer.")
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(pw_bytes, salt).decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(
            plain_password.encode("utf-8"),
            password_hash.encode("utf-8"),
        )
    except ValueError:
        return False


def create_session_token(user_id: uuid.UUID) -> str:
    return serializer.dumps({"user_id": str(user_id)})


def set_session_cookie(response: Response, user_id: uuid.UUID) -> None:
    token = create_session_token(user_id)
    is_https = settings.app_env.lower() == "production"
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=SESSION_MAX_AGE_SECONDS,
        httponly=True,
        samesite="lax",
        secure=is_https,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    is_https = settings.app_env.lower() == "production"
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        httponly=True,
        samesite="lax",
        secure=is_https,
        path="/",
    )


def get_optional_current_user(
    request: Request,
    db: Session = Depends(get_db),
) -> User | None:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token:
        return None

    try:
        payload = serializer.loads(token, max_age=SESSION_MAX_AGE_SECONDS)
    except (BadSignature, SignatureExpired):
        return None

    raw_id = payload.get("user_id")
    if not raw_id:
        return None

    try:
        user_uuid = uuid.UUID(raw_id)
    except ValueError:
        return None

    return db.query(User).filter(User.id == user_uuid).first()


def get_current_user(user: User | None = Depends(get_optional_current_user)) -> User:
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    return user