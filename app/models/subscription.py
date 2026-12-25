from sqlalchemy import JSON, Column, DateTime, Integer, String
from sqlalchemy.sql import func

from app.database import Base


class Subscription(Base):
    """
    Someone who asked for the weekly email.

    Holds the address and one week's summary, never the statement. The summary
    is cleared once it has been emailed, and unsubscribing deletes the row.
    """
    __tablename__ = "email_subscriptions"

    id = Column(Integer, primary_key=True)
    email = Column(String(254), nullable=False, index=True)
    # Sent only to the address: proves its owner is the one confirming
    token = Column(String(64), nullable=False, unique=True)
    # Given only to the browser that signed up: updates the summary
    browser_key = Column(String(64), nullable=False, unique=True)
    report = Column(JSON(none_as_null=True), nullable=True)
    report_saved_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    confirmed_at = Column(DateTime(timezone=True), nullable=True)
