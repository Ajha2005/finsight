import io
import re

import pandas as pd
from sqlalchemy.orm import Session
from app.models.transaction import Transaction
from app.ml.categorizer import categorize
from app.ml.anomaly import detect_anomalies

REQUIRED_COLUMNS = {"date", "description", "amount"}

# Banks name their columns differently. Checked in order, first match wins.
COLUMN_NAMES = {
    "date": ["date", "transaction date", "txn date", "tran date", "posting date", "value date", "value dt"],
    "description": ["description", "narration", "particulars", "details", "transaction remarks",
                    "remarks", "transaction details", "merchant", "payee"],
    "amount": ["amount", "transaction amount"],
    "debit": ["debit", "debit amount", "withdrawal", "withdrawals", "withdrawal amount",
              "withdrawal amt", "dr", "paid out", "money out"],
    "credit": ["credit", "credit amount", "deposit", "deposits", "deposit amount",
               "deposit amt", "cr", "paid in", "money in"],
    "type": ["type", "dr/cr", "cr/dr", "debit/credit", "transaction type"],
}


def _column_key(name) -> str:
    """'Withdrawal Amount (INR )' and 'withdrawal amount' are the same column."""
    name = re.sub(r"\((inr|rs\.?|₹|\$)\s*\)", "", str(name).lower())
    return re.sub(r"\s+", " ", name).strip(" .\ufeff")


def normalize_columns(df: pd.DataFrame) -> pd.DataFrame:
    """Rename columns to date / description / amount, whatever the bank calls them."""
    df = df.rename(columns={col: _column_key(col) for col in df.columns})
    df = df.loc[:, ~df.columns.duplicated()]
    for target, names in COLUMN_NAMES.items():
        found = next((n for n in names if n in df.columns), None)
        if found and target not in df.columns:
            df = df.rename(columns={found: target})

    # Separate money-out and money-in columns become one signed amount
    if "amount" not in df.columns and {"debit", "credit"} <= set(df.columns):
        debit, credit = parse_amounts(df["debit"]), parse_amounts(df["credit"])
        amount = credit.abs().fillna(0) - debit.abs().fillna(0)
        df["amount"] = amount.where(debit.notna() | credit.notna())
    elif {"amount", "type"} <= set(df.columns):
        kind = df["type"].astype(str).str.strip().str.lower()
        amount = parse_amounts(df["amount"])
        amount = amount.mask(kind.isin(["dr", "debit", "d", "withdrawal"]), -amount.abs())
        df["amount"] = amount.mask(kind.isin(["cr", "credit", "c", "deposit"]), amount.abs())
    return df


def validate_columns(df: pd.DataFrame):
    """Make sure the CSV has the columns we need."""
    missing = REQUIRED_COLUMNS - set(df.columns)
    if missing:
        raise ValueError(f"CSV is missing required columns: {', '.join(sorted(missing))}")


def parse_dates(values: pd.Series) -> pd.Series:
    """
    Year-first dates (2024-01-05) are read as written. Everything else is read
    day first (05/01/2024 is 5 January). pandas applies dayfirst to year-first
    dates too, which would swap the day and the month.
    """
    text = values.astype(str).str.strip()
    year_first = text.str.match(r"\d{4}\D")
    parsed = pd.Series(pd.NaT, index=values.index, dtype="datetime64[ns]")
    parsed[year_first] = pd.to_datetime(text[year_first], format="mixed", yearfirst=True, errors="coerce", utc=True).dt.tz_localize(None)
    parsed[~year_first] = pd.to_datetime(text[~year_first], format="mixed", dayfirst=True, errors="coerce", utc=True).dt.tz_localize(None)
    return parsed


def parse_amounts(values: pd.Series) -> pd.Series:
    """Read '₹1,200.00', '1,200.00 Dr' and '(1,200.00)' as numbers."""
    text = values.astype(str).str.strip().str.lower()
    money_out = text.str.contains(r"dr\.?$|^\(.*\)$", regex=True)
    text = text.str.replace(r"rs\.?|inr|cr\.?$|dr\.?$|[₹$,()\s]", "", regex=True)
    amount = pd.to_numeric(text, errors="coerce").replace([float("inf"), float("-inf")], float("nan"))
    return amount.mask(money_out, -amount.abs())


def clean_dataframe(df: pd.DataFrame) -> pd.DataFrame:
    """Parse dates, clean amounts, drop bad rows."""

    # Drop completely empty rows
    df = df.dropna(how="all").copy()

    df["date"] = parse_dates(df["date"])
    df["amount"] = parse_amounts(df["amount"])

    # Drop rows without a readable date and amount, such as a closing balance
    readable = df["date"].notna() & df["amount"].notna()
    if not readable.all():
        print(f"⚠️  Dropping {(~readable).sum()} rows without a readable date and amount")
    df = df[readable].copy()

    # Convert date to Python date object
    df["date"] = df["date"].dt.date

    # Clean description
    df["description"] = df["description"].fillna("").astype(str).str.strip()

    return df


def _read_csv(file) -> pd.DataFrame:
    """Read a CSV, skipping the account details some banks print above the table."""
    raw = file.read()
    try:
        text = raw.decode("utf-8-sig") if isinstance(raw, bytes) else raw
    except UnicodeDecodeError:
        text = raw.decode("cp1252", errors="replace")

    lines = text.splitlines(keepends=True)
    start = 0
    for i, line in enumerate(lines[:40]):
        cells = {_column_key(cell.strip().strip('"')) for cell in line.split(",")}
        if cells & set(COLUMN_NAMES["date"]) and cells & set(COLUMN_NAMES["description"]):
            start = i
            break

    try:
        return pd.read_csv(io.StringIO("".join(lines[start:])), skipinitialspace=True, index_col=False)
    except Exception as e:
        raise ValueError(f"Could not read CSV file: {e}")


def load_transactions(file) -> tuple[pd.DataFrame, int]:
    """Read and clean a statement. Returns the rows and how many were unreadable."""
    df = normalize_columns(_read_csv(file))
    validate_columns(df)

    total = len(df.dropna(how="all"))
    df = clean_dataframe(df)
    if df.empty:
        raise ValueError("No valid transactions found in the CSV.")
    return df, total - len(df)


def ingest_csv(file, db: Session) -> dict:
    """
    Main ingestion function.
    Takes an uploaded file + DB session.
    Returns a summary of what was ingested.
    """

    df, _ = load_transactions(file)

    # Save to database
    saved = 0
    skipped = 0

    for _, row in df.iterrows():
        # Skip duplicate: same date + description + amount
        exists = db.query(Transaction).filter(
            Transaction.date == row["date"],
            Transaction.description == row["description"],
            Transaction.amount == row["amount"]
        ).first()

        if exists:
            skipped += 1
            continue

        transaction = Transaction(
            date=row["date"],
            description=row["description"],
            amount=row["amount"],
            category=categorize(row["description"], row["amount"]),  # ML categorization
        )
        db.add(transaction)
        saved += 1

    db.commit()

    # Run anomaly detection on all transactions after ingestion
    anomaly_result = detect_anomalies(db)

    return {
        "total_rows": len(df),
        "saved": saved,
        "skipped_duplicates": skipped,
        "anomaly_detection": anomaly_result
    }