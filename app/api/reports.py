import secrets

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy.orm import Session

from app.core.config import settings
from app.database import get_db
from app.schemas.subscription import Key, ReportUpdate, SignUp, Token
from app.services import weekly_email

router = APIRouter()


def require_email():
    if not weekly_email.configured():
        raise HTTPException(status_code=503, detail="Weekly emails aren't set up on this server")


@router.get("/reports/available")
def available():
    """Whether this server can send weekly emails."""
    return {"available": weekly_email.configured()}


@router.post("/reports/subscribe", status_code=202, dependencies=[Depends(require_email)])
def subscribe(body: SignUp, db: Session = Depends(get_db)):
    """Email a confirmation link. Nothing else is sent until it's used."""
    try:
        return {"key": weekly_email.sign_up(db, body.email, body.report)}
    except weekly_email.TooMany as e:
        raise HTTPException(status_code=429, detail=str(e))
    except Exception as e:
        print(f"❌ Confirmation email failed: {type(e).__name__}")
        raise HTTPException(status_code=502, detail="The confirmation email couldn't be sent. Try again later.")


@router.post("/reports/confirm", dependencies=[Depends(require_email)])
def confirm(body: Token, db: Session = Depends(get_db)):
    if not weekly_email.confirm(db, body.token):
        raise HTTPException(status_code=404, detail="That link has expired. Sign up again to get a new one.")
    return {"confirmed": True}


@router.post("/reports/status", dependencies=[Depends(require_email)])
def status(body: Key, db: Session = Depends(get_db)):
    row = weekly_email.by_key(db, body.key)
    if row is None:
        raise HTTPException(status_code=404, detail="No such subscription")
    return {"confirmed": row.confirmed_at is not None, "week_start": row.report and row.report["week_start"],
            "week_end": row.report and row.report["week_end"]}


@router.put("/reports/current", dependencies=[Depends(require_email)])
def update(body: ReportUpdate, db: Session = Depends(get_db)):
    """Replace the saved week with one from a newer statement."""
    row = weekly_email.update_report(db, body.key, body.report)
    if row is None:
        raise HTTPException(status_code=404, detail="No such subscription")
    return {"confirmed": row.confirmed_at is not None, "week_start": row.report["week_start"], "week_end": row.report["week_end"]}


@router.post("/reports/stop", dependencies=[Depends(require_email)])
def stop(body: Key, db: Session = Depends(get_db)):
    """Unsubscribe from the browser that signed up."""
    weekly_email.leave(db, key=body.key)
    return {"unsubscribed": True}


@router.post("/reports/unsubscribe", dependencies=[Depends(require_email)])
def unsubscribe(token: str, db: Session = Depends(get_db)):
    """Used by the link in each email, and by the unsubscribe button in mail apps."""
    weekly_email.leave(db, token=token)
    return {"unsubscribed": True}


@router.get("/cron/weekly", include_in_schema=False)
def cron(authorization: str = Header(""), db: Session = Depends(get_db)):
    """Called once a day by Vercel Cron, which sends CRON_SECRET."""
    expected = f"Bearer {settings.CRON_SECRET}"
    if not settings.CRON_SECRET or not secrets.compare_digest(authorization.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="Unauthorized")
    require_email()
    return weekly_email.send_due(db)
