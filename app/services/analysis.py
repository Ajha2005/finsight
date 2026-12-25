"""Analyse a statement in memory, without storing it."""
import io
from dataclasses import dataclass
from datetime import date
from statistics import median
from typing import Optional

from app.ml.anomaly import MIN_TRANSACTIONS, score_transactions
from app.ml.categorizer import categorize
from app.services.ingestion import load_transactions

MAX_ROWS = 10_000

# A payment has to be this many times the typical one before size is given
# as the reason it stands out.
NOTABLE_RATIO = 2.5


@dataclass
class Row:
    date: date
    description: str
    amount: float
    category: str
    is_anomaly: int = 0
    anomaly_score: Optional[float] = None


def _is_monthly(row: Row, rows: list[Row]) -> int:
    """How many months this same payment appears in, or 0 if it isn't a monthly one."""
    same = [
        r for r in rows
        if r.description.lower() == row.description.lower()
        and abs(r.amount - row.amount) <= 0.05 * abs(row.amount)
    ]
    months = {(r.date.year, r.date.month) for r in same}
    # Once a month, in at least three months
    return len(months) if len(months) >= 3 and len(same) == len(months) else 0


def _reason(row: Row, rows: list[Row]) -> dict:
    """
    The plainest true thing that sets a flagged row apart.

    Isolation Forest gives a score, not a reason, so this compares the row with
    the rest of the statement. It describes the row; it is not the model's own
    explanation.
    """
    months = _is_monthly(row, rows)
    if months:
        return {"kind": "monthly", "months": months}

    if row.amount > 0:
        credits = sum(1 for r in rows if r.amount > 0)
        return {"kind": "money_in", "count": credits, "total": len(rows)}

    size = abs(row.amount)
    spends = [r for r in rows if r.amount < 0]
    peers = [abs(r.amount) for r in spends if r.category == row.category and r is not row]
    if len(peers) >= 3:
        typical = median(peers)
        if typical and size / typical >= NOTABLE_RATIO:
            return {"kind": "large_for_category", "ratio": round(size / typical, 1), "typical": round(typical, 2)}

    others = [abs(r.amount) for r in spends if r is not row]
    typical = median(others) if others else 0
    if typical and size / typical >= NOTABLE_RATIO:
        return {"kind": "large_overall", "ratio": round(size / typical, 1), "typical": round(typical, 2)}

    if len(peers) < 3:
        return {"kind": "rare_category", "count": len(peers) + 1}
    return {"kind": "combination"}


def analyze_csv(content: bytes) -> dict:
    df, dropped = load_transactions(io.BytesIO(content))
    if len(df) > MAX_ROWS:
        raise ValueError(f"That statement has {len(df):,} rows. The limit is {MAX_ROWS:,}.")

    rows = [
        Row(date=r.date, description=r.description, amount=float(r.amount), category=categorize(r.description, r.amount))
        for r in df.itertuples(index=False)
    ]
    rows.sort(key=lambda r: r.date)

    checked = len(rows) >= MIN_TRANSACTIONS
    if checked:
        flags, scores = score_transactions(rows)
        for row, flag, score in zip(rows, flags, scores):
            row.is_anomaly = flag
            row.anomaly_score = score

    return {
        "transactions": [
            {
                "id": i,
                "date": row.date.isoformat(),
                "description": row.description,
                "amount": round(row.amount, 2),
                "category": row.category,
                "is_anomaly": row.is_anomaly,
                "anomaly_score": row.anomaly_score,
                "reason": _reason(row, rows) if row.is_anomaly else None,
            }
            for i, row in enumerate(rows)
        ],
        "skipped_rows": dropped,
        "anomaly_detection": "completed" if checked else "skipped",
    }
