from functools import lru_cache

from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker
from app.core.config import settings

# Without a database the app still starts, and only the parts that store data are off.
engine = create_engine(settings.database_url, pool_pre_ping=True) if settings.database_url else None

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


@lru_cache
def create_tables():
    """Runs on first use, so analysing a statement never waits for the database."""
    from app.models import subscription, transaction  # noqa: F401
    Base.metadata.create_all(bind=engine)


def get_db():
    if engine is None:
        raise HTTPException(status_code=503, detail="No database is configured on this server")
    create_tables()
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
