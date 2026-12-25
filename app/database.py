from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker
from app.core.config import settings

# Without DATABASE_URL the app still starts, and only the stored API is off.
engine = create_engine(settings.DATABASE_URL) if settings.DATABASE_URL else None

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def get_db():
    if engine is None:
        raise HTTPException(status_code=503, detail="No database is configured on this server")
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
