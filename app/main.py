import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app.api import analyze, reports, routes
from app.database import create_tables, engine

ON_VERCEL = bool(os.getenv("VERCEL"))


@asynccontextmanager
async def lifespan(app: FastAPI):
    # The API owner's scheduled jobs need a database and a process that keeps running,
    # so they stay off on Vercel, where the server stops between requests.
    scheduler = None
    if engine is not None and not ON_VERCEL:
        create_tables()
        from app.services.scheduler import start_scheduler
        scheduler = start_scheduler()
    yield
    if scheduler is not None:
        scheduler.shutdown()


app = FastAPI(
    title="FinSight API",
    description="Personal Finance Anomaly Detection & Intelligence API",
    version="1.1.0",
    lifespan=lifespan
)

app.include_router(analyze.router, prefix="/api/v1")
app.include_router(reports.router, prefix="/api/v1")
app.include_router(routes.router, prefix="/api/v1")

# The web app. On Vercel the CDN serves public/, so only mount it elsewhere.
if not ON_VERCEL:
    app.mount("/", StaticFiles(directory="public", html=True), name="public")
