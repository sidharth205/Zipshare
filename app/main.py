from pathlib import Path
from fastapi import FastAPI
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.db import Base, engine
from app import models  # noqa: F401 - ensures models are registered with Base
from app.routes_auth import router as auth_router
from app.routes_files import router as files_router
from app.routes_shares import router as shares_router
from app.routes_analytics import router as analytics_router
from app.routes_shares_manage import router as shares_manage_router
from app.routes_audit import router as audit_router

BASE_DIR = Path(__file__).resolve().parent

app = FastAPI(title=settings.app_name)
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")
app.include_router(auth_router)
app.include_router(files_router)
app.include_router(shares_router)
app.include_router(analytics_router)
app.include_router(shares_manage_router)
app.include_router(audit_router)


@app.on_event("startup")
def on_startup():
    Base.metadata.create_all(bind=engine)


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "app": settings.app_name,
        "env": settings.app_env,
        "s3_bucket": settings.s3_bucket_name,
        "s3_region": settings.aws_region,
    }


@app.get("/", response_class=HTMLResponse)
def home():
    html_path = BASE_DIR / "templates" / "index.html"
    return html_path.read_text(encoding="utf-8")


@app.get("/s/{token}", response_class=HTMLResponse)
def public_share_page(token: str):
    html_path = BASE_DIR / "templates" / "share.html"
    return html_path.read_text(encoding="utf-8")