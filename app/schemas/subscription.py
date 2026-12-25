import re
from datetime import date
from typing import Annotated, Optional

from pydantic import BaseModel, Field, field_validator

from app.ml.categorizer import CATEGORY_KEYWORDS

Amount = Annotated[float, Field(ge=0, le=1e12, allow_inf_nan=False)]
Secret = Annotated[str, Field(min_length=20, max_length=64)]


class CategoryTotal(BaseModel):
    category: str
    total: Amount

    @field_validator("category")
    @classmethod
    def known(cls, value):
        if value not in CATEGORY_KEYWORDS and value != "miscellaneous":
            raise ValueError("Unknown category")
        return value


class Biggest(BaseModel):
    description: str = Field(max_length=500)
    amount: Amount

    @field_validator("description")
    @classmethod
    def plain(cls, value):
        # Goes into an email, so nothing a mail app could turn into a link
        return re.sub(r"\s+", " ", re.sub(r"[^\w\s&-]", " ", value)).strip()[:60]


class WeekSummary(BaseModel):
    """All that is saved for the email."""
    week_start: date
    week_end: date
    money_out: Amount
    money_in: Amount
    payments: int = Field(ge=0, le=10_000)
    previous_out: Optional[Amount] = None
    top_categories: list[CategoryTotal] = Field(max_length=3)
    biggest: Optional[Biggest] = None
    unusual: int = Field(ge=0, le=10_000)
    is_sample: bool = False


class SignUp(BaseModel):
    email: str = Field(max_length=254)
    report: WeekSummary

    @field_validator("email")
    @classmethod
    def valid_address(cls, value):
        value = value.strip().lower()
        if not re.fullmatch(r"[a-z0-9._%+\-]+@[a-z0-9\-]+(\.[a-z0-9\-]+)*\.[a-z]{2,}", value):
            raise ValueError("That doesn't look like an email address")
        return value


class ReportUpdate(BaseModel):
    key: Secret
    report: WeekSummary


class Key(BaseModel):
    key: Secret


class Token(BaseModel):
    token: Secret
