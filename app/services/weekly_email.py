"""The opt-in weekly email: signing up, confirming, sending and leaving."""
import secrets
import time
from datetime import datetime, timedelta, timezone
from html import escape

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.subscription import Subscription
from app.schemas.subscription import WeekSummary
from app.services.email import Mailer

CONFIRM_WITHIN = timedelta(days=2)
PER_ADDRESS_PER_DAY = 3
SIGNUPS_PER_DAY = 100      # A Gmail account can send 500 emails a day
SENDS_PER_RUN = 350
RUN_SECONDS = 200


class TooMany(Exception):
    pass


def configured() -> bool:
    return bool(settings.database_url and settings.ALERT_EMAIL_FROM and settings.ALERT_EMAIL_PASSWORD
                and settings.CRON_SECRET and settings.site_url)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _link(action: str, token: str) -> str:
    # After the #, so the token never reaches a server log
    return f"{settings.site_url}/email.html#{action}={token}"


def _page(title: str, body: str, footer: str) -> str:
    return (
        '<div style="background:#eef5f4;padding:24px 12px;font-family:Arial,sans-serif;color:#0a2327">'
        '<div style="max-width:520px;margin:auto;background:#fff;border-radius:14px;overflow:hidden">'
        '<div style="background:#04282d;color:#f1fbf9;padding:22px 28px;font-size:17px;font-weight:bold">FinSight</div>'
        f'<div style="padding:28px;font-size:16px;line-height:1.55"><h1 style="font-size:26px;line-height:1.2;margin:0 0 16px">{title}</h1>{body}</div>'
        f'<div style="padding:18px 28px;border-top:1px solid #dce6e5;font-size:14px;line-height:1.5;color:#526a6d">{footer}</div></div></div>'
    )


# ─── Signing up ───────────────────────────────────────────────────────────────

def sign_up(db: Session, email: str, report: WeekSummary) -> str:
    """Save a pending sign-up and email its confirmation link. Returns the browser's key."""
    since = _now() - timedelta(days=1)
    recent = select(func.count()).select_from(Subscription).where(Subscription.created_at > since)
    if db.scalar(recent.where(Subscription.email == email)) >= PER_ADDRESS_PER_DAY:
        raise TooMany("That address has had several confirmation emails today. Check its spam folder, or try again tomorrow.")
    if db.scalar(recent) >= SIGNUPS_PER_DAY:
        raise TooMany("Sign-ups are full for today. Try again tomorrow.")

    row = Subscription(
        email=email, token=secrets.token_urlsafe(32), browser_key=secrets.token_urlsafe(32),
        report=report.model_dump(mode="json"), report_saved_at=_now(),
    )
    db.add(row)
    db.commit()

    link = _link("confirm", row.token)
    # Nothing the visitor typed or uploaded goes in this one: the address isn't proven yet
    text = (
        "Someone, hopefully you, asked FinSight to email a weekly spending report to this address.\n\n"
        f"Confirm it here within 2 days:\n{link}\n\n"
        "If it wasn't you, ignore this email. Nothing more will be sent, and the address is deleted after 2 days."
    )
    html = _page(
        "Confirm your weekly report",
        "<p>Someone, hopefully you, asked FinSight to email a weekly spending report to this address.</p>"
        f'<p style="margin:26px 0"><a href="{link}" style="background:#0e7c7b;color:#fff;text-decoration:none;font-weight:bold;padding:14px 24px;border-radius:99px;display:inline-block">Confirm this address</a></p>'
        "<p>The link works for 2 days.</p>",
        "If it wasn’t you, ignore this email. Nothing more will be sent, and the address is deleted after 2 days.",
    )
    try:
        with Mailer() as mailer:
            mailer.send(email, "Confirm your FinSight weekly report", text, html)
    except Exception:
        db.delete(row)
        db.commit()
        raise
    return row.browser_key


def confirm(db: Session, token: str) -> bool:
    row = db.scalar(select(Subscription).where(Subscription.token == token))
    if row is None or (row.confirmed_at is None and row.created_at < _now() - CONFIRM_WITHIN):
        return False
    if row.confirmed_at is None:
        row.confirmed_at = _now()
        # One subscription per address: the newest confirmed sign-up wins
        db.execute(delete(Subscription).where(Subscription.email == row.email, Subscription.id != row.id))
        db.commit()
    return True


def by_key(db: Session, key: str) -> Subscription | None:
    return db.scalar(select(Subscription).where(Subscription.browser_key == key))


def update_report(db: Session, key: str, report: WeekSummary) -> Subscription | None:
    row = by_key(db, key)
    if row is not None:
        row.report = report.model_dump(mode="json")
        row.report_saved_at = _now()
        db.commit()
    return row


def leave(db: Session, *, token: str | None = None, key: str | None = None) -> None:
    """Delete everything held for this subscription."""
    match = Subscription.token == token if token else Subscription.browser_key == key
    db.execute(delete(Subscription).where(match))
    db.commit()


# ─── The Monday email ─────────────────────────────────────────────────────────

def _money(amount: float) -> str:
    """Indian grouping: 1234567 is ₹12,34,567."""
    digits = str(round(abs(amount)))
    head, tail = digits[:-3], digits[-3:]
    groups = []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return "₹" + ",".join([*groups, tail])


def _category(name: str) -> str:
    return "ATM cash" if name == "atm" else name.capitalize()


def write_report(report: WeekSummary, token: str) -> tuple[str, str, str]:
    """Returns the subject, the plain text and the HTML."""
    start, end = report.week_start, report.week_end
    period = f"{start.day} {start:%b} to {end.day} {end:%b %Y}"
    headline = f"{_money(report.money_out)} went out"

    lines = []
    if report.previous_out:
        change = round((report.money_out - report.previous_out) / report.previous_out * 100)
        lines.append("About the same as the week before." if change == 0
                     else f"{abs(change)}% {'more' if change > 0 else 'less'} than the week before.")
    if report.money_in:
        lines.append(f"{_money(report.money_in)} came in.")
    if report.biggest:
        lines.append(f"Biggest payment: {report.biggest.description or 'no description'}, {_money(report.biggest.amount)}.")
    if report.unusual:
        lines.append(f"{report.unusual} payment{'s' if report.unusual > 1 else ''} worth a second look.")
    if report.is_sample:
        lines.insert(0, "This is the sample statement, so the payments are made up.")

    unsubscribe = _link("unsubscribe", token)
    totals = [(_category(c.category), _money(c.total)) for c in report.top_categories]
    text = "\n".join([
        f"{headline}, {period}", "", *lines, "",
        *(["Where it went:"] + [f"  {name}: {amount}" for name, amount in totals] + [""] if totals else []),
        f"For next Monday's report, open a newer statement: {settings.site_url}", "",
        f"This week's summary is now deleted from FinSight. Unsubscribe: {unsubscribe}",
    ])
    rows = "".join(
        f'<tr><td style="padding:9px 0;border-top:1px solid #dce6e5">{escape(name)}</td>'
        f'<td style="padding:9px 0;border-top:1px solid #dce6e5;text-align:right;font-weight:bold">{amount}</td></tr>'
        for name, amount in totals
    )
    html = _page(
        headline,
        f'<p style="margin:0 0 16px;color:#526a6d">{period}</p>'
        + "".join(f'<p style="margin:0 0 8px">{escape(line)}</p>' for line in lines)
        + (f'<table style="width:100%;border-collapse:collapse;margin:20px 0">{rows}</table>' if rows else "")
        + f'<p>For next Monday’s report, <a href="{settings.site_url}" style="color:#0e7c7b">open a newer statement</a>.</p>',
        f'This week’s summary is now deleted from FinSight. <a href="{unsubscribe}" style="color:#526a6d">Unsubscribe</a>',
    )
    return f"Your week: {headline}", text, html


def last_monday(now: datetime) -> datetime:
    """The latest Monday, 02:00 UTC (7:30 in India), when the emails are due."""
    monday = (now - timedelta(days=now.weekday())).replace(hour=2, minute=0, second=0, microsecond=0)
    return monday if monday <= now else monday - timedelta(weeks=1)


def send_due(db: Session, now: datetime | None = None) -> dict:
    """
    Email every summary saved before the latest Monday, and tidy up.

    Runs daily. A summary is cleared once sent, so a second run on the same day
    sends nothing, and a Monday that was missed is caught up on Tuesday.
    """
    now = now or _now()
    started = time.monotonic()
    db.execute(delete(Subscription).where(Subscription.confirmed_at.is_(None), Subscription.created_at < now - CONFIRM_WITHIN))
    db.commit()

    due = select(Subscription).where(
        Subscription.confirmed_at.is_not(None), Subscription.report.is_not(None),
        Subscription.report_saved_at < last_monday(now),
    ).order_by(Subscription.id).limit(1).with_for_update(skip_locked=True)

    sent = failed = last_id = 0
    if db.scalar(due) is None:
        db.commit()
        return {"sent": 0, "failed": 0}

    with Mailer() as mailer:
        while sent + failed < SENDS_PER_RUN and time.monotonic() - started < RUN_SECONDS:
            row = db.scalar(due.where(Subscription.id > last_id))
            if row is None:
                break
            last_id = row.id
            try:
                subject, text, html = write_report(WeekSummary(**row.report), row.token)
                one_click = f"{settings.site_url}/api/v1/reports/unsubscribe?token={row.token}"
                mailer.send(row.email, subject, text, html, unsubscribe=one_click)
            except Exception as e:
                failed += 1
                print(f"❌ Weekly email {row.id} failed: {type(e).__name__}")
                db.rollback()
                continue
            row.report = row.report_saved_at = None
            db.commit()
            sent += 1
    db.commit()
    return {"sent": sent, "failed": failed}
