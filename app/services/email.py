import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr

from app.core.config import settings


class Mailer:
    """One SMTP connection, for one or many emails. Raises if sending fails."""

    def __enter__(self):
        context = ssl.create_default_context()
        if settings.SMTP_PORT == 465:
            self.server = smtplib.SMTP_SSL(settings.SMTP_HOST, settings.SMTP_PORT, timeout=20, context=context)
        else:
            self.server = smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=20)
        try:
            if settings.SMTP_PORT != 465:
                self.server.starttls(context=context)
            # Google shows app passwords with spaces in them
            self.server.login(settings.ALERT_EMAIL_FROM, settings.ALERT_EMAIL_PASSWORD.replace(" ", ""))
        except Exception:
            self.server.close()
            raise
        return self

    def __exit__(self, *_):
        try:
            self.server.quit()
        except smtplib.SMTPException:
            self.server.close()

    def send(self, to: str, subject: str, text: str, html: str | None = None, unsubscribe: str | None = None):
        msg = EmailMessage()
        msg["From"] = formataddr(("FinSight", settings.ALERT_EMAIL_FROM))
        msg["To"] = to
        msg["Subject"] = subject
        if unsubscribe:
            msg["List-Unsubscribe"] = f"<{unsubscribe}>"
            msg["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"
        msg.set_content(text)
        if html:
            msg.add_alternative(html, subtype="html")
        self.server.send_message(msg)


def send_email(subject: str, body: str):
    """Send a plain text email alert to the API's owner."""
    try:
        with Mailer() as mailer:
            mailer.send(settings.ALERT_EMAIL_TO, subject, body)
        print(f"✅ Email sent: {subject}")

    except Exception as e:
        print(f"❌ Email failed: {e}")


def send_anomaly_alert(anomalies: list):
    """Send an alert email listing all flagged anomalies."""
    if not anomalies:
        return

    lines = ["⚠️ FinSight Anomaly Alert\n"]
    lines.append(f"{len(anomalies)} unusual transaction(s) detected:\n")

    for t in anomalies:
        lines.append(f"  • {t.date} | {t.description} | ₹{t.amount} | Score: {t.anomaly_score}")

    lines.append("\nLog in to review these transactions.")
    body = "\n".join(lines)

    send_email("⚠️ FinSight: Anomalies Detected", body)


def send_weekly_report_email(report: dict):
    """Send the weekly report as an email."""
    s = report["summary"]
    v = report["vs_last_week"]
    period = report["report_period"]

    lines = [
        f"📊 FinSight Weekly Report",
        f"Period: {period['from']} to {period['to']}",
        f"",
        f"💰 Total Spent: ₹{s['total_spent']}",
        f"💵 Total Income: ₹{s['total_income']}",
        f"📈 Net: ₹{s['net']}",
        f"🔢 Transactions: {s['total_transactions']}",
        f"🚨 Anomalies: {s['anomalies_flagged']}",
        f"",
        f"vs Last Week: {v['verdict']}",
        f"",
        f"Top Categories:",
    ]

    for cat in report["top_categories"]:
        lines.append(f"  • {cat['category']}: ₹{cat['total_spent']}")

    if report["biggest_expense"]:
        b = report["biggest_expense"]
        lines.append(f"\nBiggest Expense: {b['description']} — ₹{abs(b['amount'])}")

    body = "\n".join(lines)
    send_email(f"📊 FinSight Weekly Report ({period['from']})", body)