"""The opt-in weekly email, from sign-up to unsubscribe."""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.database import Base, get_db
from app.main import app
from app.models.subscription import Subscription
from app.services import weekly_email

engine = create_engine(settings.DATABASE_URL + "_test")
Session = sessionmaker(bind=engine)
client = TestClient(app)
API = "/api/v1/reports"
REPORT = {
    "week_start": "2026-11-23", "week_end": "2026-11-29", "money_out": 123456, "money_in": 500, "payments": 9,
    "previous_out": 100000, "top_categories": [{"category": "food", "total": 900}],
    "biggest": {"description": "<b>EVIL</b> http://bad.example/x", "amount": 700}, "unusual": 1,
}
MONDAY = datetime(2026, 11, 30, 2, 20, tzinfo=timezone.utc)


@pytest.fixture(autouse=True)
def outbox(monkeypatch):
    def test_db():
        with Session() as db:
            yield db

    class Outbox(list):
        pass

    box = Outbox()

    class FakeMailer:
        fail = False

        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def send(self, to, subject, text, html=None, unsubscribe=None):
            if FakeMailer.fail:
                raise OSError("mail server is down")
            box.append({"to": to, "subject": subject, "text": text, "html": html, "unsubscribe": unsubscribe})

    before = app.dependency_overrides.get(get_db)
    app.dependency_overrides[get_db] = test_db
    monkeypatch.setattr(weekly_email, "Mailer", FakeMailer)
    for name, value in {"ALERT_EMAIL_FROM": "from@example.com", "ALERT_EMAIL_PASSWORD": "x",
                        "CRON_SECRET": "cron-secret", "SITE_URL": "https://site.example"}.items():
        monkeypatch.setattr(settings, name, value)
    Base.metadata.create_all(engine)
    box.mailer = FakeMailer
    yield box
    Base.metadata.drop_all(engine)
    if before:
        app.dependency_overrides[get_db] = before


def sign_up(email="a@example.com", report=REPORT):
    return client.post(f"{API}/subscribe", json={"email": email, "report": report})


def rows():
    with Session() as db:
        return db.scalars(select(Subscription).order_by(Subscription.id)).all()


def age(days):
    """Make every row look older."""
    with Session() as db:
        for row in db.scalars(select(Subscription)):
            row.created_at -= timedelta(days=days)
        db.commit()


def run(now=MONDAY, saved_at=MONDAY - timedelta(days=3)):
    with Session() as db:
        for row in db.scalars(select(Subscription)):
            if row.report:
                row.report_saved_at = saved_at
        db.commit()
        return weekly_email.send_due(db, now)


def confirm_latest():
    token = rows()[-1].token
    assert client.post(f"{API}/confirm", json={"token": token}).status_code == 200
    return token


def test_nothing_is_sent_until_the_address_is_confirmed(outbox):
    res = sign_up()
    assert res.status_code == 202
    row = rows()[0]
    assert res.json() == {"key": row.browser_key}  # never the token
    assert row.token in outbox[0]["text"]
    assert "EVIL" not in outbox[0]["text"] + outbox[0]["html"]
    assert run()["sent"] == 0


def test_monday_email_goes_once_and_clears_the_summary(outbox):
    sign_up()
    token = confirm_latest()
    assert run() == {"sent": 1, "failed": 0}
    mail = outbox[-1]
    assert mail["subject"] == "Your week: ₹1,23,456 went out"
    assert "23% more than the week before." in mail["text"]
    assert token in mail["unsubscribe"] and f"#unsubscribe={token}" in mail["html"]
    assert "<b>EVIL" not in mail["html"] and "http://bad" not in mail["text"]
    assert rows()[0].report is None
    assert run() == {"sent": 0, "failed": 0}


def test_a_summary_waits_for_the_next_monday(outbox):
    sign_up()
    confirm_latest()
    tuesday = MONDAY + timedelta(days=1)
    assert run(now=tuesday + timedelta(hours=1), saved_at=tuesday)["sent"] == 0
    # and a missed Monday is caught up the day after
    assert run(now=tuesday + timedelta(days=7), saved_at=tuesday)["sent"] == 1


def test_a_failed_send_is_kept_for_the_next_run(outbox):
    sign_up()
    confirm_latest()
    outbox.mailer.fail = True
    assert run() == {"sent": 0, "failed": 1}
    outbox.mailer.fail = False
    assert run()["sent"] == 1


def test_leaving_deletes_everything(outbox):
    key = sign_up().json()["key"]
    assert client.post(f"{API}/stop", json={"key": key}).status_code == 200
    assert rows() == []
    sign_up()
    assert client.post(f"{API}/unsubscribe", params={"token": rows()[0].token}).status_code == 200
    assert rows() == []


def test_someone_else_cannot_change_a_confirmed_subscription(outbox):
    key = sign_up().json()["key"]
    confirm_latest()
    sign_up(report={**REPORT, "money_out": 1})
    assert run()["sent"] == 1
    assert "1,23,456" in outbox[-1]["subject"]
    assert client.post(f"{API}/status", json={"key": key}).json()["confirmed"] is True


def test_newest_confirmed_sign_up_replaces_the_older(outbox):
    old = sign_up().json()["key"]
    confirm_latest()
    sign_up()
    confirm_latest()
    assert len(rows()) == 1
    assert client.post(f"{API}/status", json={"key": old}).status_code == 404


def test_update_replaces_the_week(outbox):
    key = sign_up().json()["key"]
    res = client.put(f"{API}/current", json={"key": key, "report": {**REPORT, "week_start": "2026-11-30"}})
    assert res.json()["week_start"] == "2026-11-30"
    assert client.put(f"{API}/current", json={"key": "x" * 30, "report": REPORT}).status_code == 404


def test_expired_links_and_addresses_are_removed(outbox):
    sign_up()
    age(3)
    assert client.post(f"{API}/confirm", json={"token": rows()[0].token}).status_code == 404
    run(now=datetime.now(timezone.utc))
    assert rows() == []


def test_limits_and_bad_input(outbox, monkeypatch):
    assert [sign_up().status_code for _ in range(4)] == [202, 202, 202, 429]
    monkeypatch.setattr(weekly_email, "SIGNUPS_PER_DAY", 3)
    assert sign_up("b@example.com").status_code == 429
    for bad in ("nope", "a@b", "a@example.com\nBcc: c@example.com", "a@example.com, b@example.com"):
        assert sign_up(bad).status_code == 422


def test_failed_confirmation_email_saves_nothing(outbox):
    outbox.mailer.fail = True
    try:
        assert sign_up().status_code == 502
    finally:
        outbox.mailer.fail = False
    assert rows() == []


def test_cron_needs_its_secret(outbox, monkeypatch):
    url = "/api/v1/cron/weekly"
    assert client.get(url).status_code == 401
    assert client.get(url, headers={"Authorization": "Bearer nope"}).status_code == 401
    assert client.get(url, headers={"Authorization": "Bearer cron-secret"}).json() == {"sent": 0, "failed": 0}
    monkeypatch.setattr(settings, "CRON_SECRET", "")
    assert client.get(url, headers={"Authorization": "Bearer "}).status_code == 401


def test_off_when_not_set_up(monkeypatch):
    monkeypatch.setattr(settings, "ALERT_EMAIL_PASSWORD", "")
    assert client.get(f"{API}/available").json() == {"available": False}
    assert sign_up().status_code == 503
