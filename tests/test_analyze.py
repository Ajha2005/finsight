"""The public /analyze endpoint and the statement formats it reads."""
import io
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.ingestion import load_transactions

client = TestClient(app)


def rows(csv: str):
    df, skipped = load_transactions(io.BytesIO(csv.encode()))
    return list(df[["date", "description", "amount"]].itertuples(index=False, name=None)), skipped


def analyze(csv: str, name="statement.csv"):
    return client.post("/api/v1/analyze", files={"file": (name, csv.encode(), "text/csv")})


def test_year_first_dates_keep_day_and_month():
    got, skipped = rows("Date,Description,Amount\n2024-01-05,A,-1\n2024-01-13,B,-2")
    assert [r[0] for r in got] == [date(2024, 1, 5), date(2024, 1, 13)]
    assert skipped == 0


@pytest.mark.parametrize("text", ["05/01/2024", "05-01-24", "5 Jan 2024", "05-Jan-2024"])
def test_other_dates_are_day_first(text):
    got, _ = rows(f"Date,Description,Amount\n{text},A,-1")
    assert got[0][0] == date(2024, 1, 5)


@pytest.mark.parametrize("text,value", [
    ('"₹1,200.50"', 1200.5), ("-320", -320), ("450.00 Dr", -450), ("450.00 Cr", 450), ('"(1,000)"', -1000), ("Rs. 99", 99),
])
def test_amount_formats(text, value):
    got, _ = rows(f"Date,Description,Amount\n2024-01-05,A,{text}")
    assert got[0][2] == value


def test_bank_export_with_preamble_and_two_amount_columns():
    got, skipped = rows(
        "Account holder,A Person\nBranch,Patiala\n\n"
        "Txn Date,Narration,Ref No.,Withdrawal Amount (INR ),Deposit Amount (INR ),Balance\n"
        '05/01/2024,UPI SWIGGY,1,"1,320.00",,100\n'
        "06/01/2024,SALARY,2,,50000.00,50100\n"
        "Closing balance,,,,,50100\n"
    )
    assert got == [(date(2024, 1, 5), "UPI SWIGGY", -1320.0), (date(2024, 1, 6), "SALARY", 50000.0)]
    assert skipped == 1


def test_amount_with_type_column():
    got, _ = rows("Date,Description,Amount,Dr/Cr\n05/01/2024,A,100,DR\n05/01/2024,B,100,CR")
    assert [r[2] for r in got] == [-100, 100]


def test_analyze_flags_the_odd_payment():
    csv = "Date,Description,Amount\n" + "".join(
        f"2024-01-{d:02d},SWIGGY ORDER,-{300 + d}\n" for d in range(1, 29)
    ) + "2024-01-15,SWIGGY PARTY ORDER,-9000\n"
    body = analyze(csv).json()
    assert len(body["transactions"]) == 29
    odd = next(t for t in body["transactions"] if t["amount"] == -9000)
    assert odd["category"] == "food"
    assert odd["is_anomaly"] == 1
    assert odd["reason"]["kind"] == "large_for_category"


def test_analyze_short_statement_is_not_checked():
    body = analyze("Date,Description,Amount\n2024-01-05,AMAZON,-45.99").json()
    assert body["anomaly_detection"] == "skipped"
    assert body["transactions"][0]["is_anomaly"] == 0


def test_analyze_rejects_what_it_cannot_read():
    assert analyze("hello", "notes.txt").status_code == 400
    missing = analyze("Name,Value\nfoo,bar")
    assert missing.status_code == 422
    assert "amount, date, description" in missing.json()["detail"]
    assert analyze("").status_code == 422
    assert analyze("Date,Description,Amount\n" + "x" * 4_000_001).status_code == 413


def test_money_out_is_never_income():
    body = analyze("Date,Description,Amount\n2024-01-05,NEFT TRANSFER OUT,-500\n2024-01-06,SALARY CREDIT,500").json()
    assert [t["category"] == "income" for t in body["transactions"]] == [False, True]


def test_a_flagged_monthly_payment_says_so():
    csv = "Date,Description,Amount\n" + "".join(
        f"2024-{m:02d}-{d:02d},SWIGGY ORDER,-{300 + d}\n" for m in range(1, 5) for d in range(2, 28)
    ) + "".join(f"2024-{m:02d}-01,SALARY CREDIT,50000\n" for m in range(1, 5))
    salary = [t for t in analyze(csv).json()["transactions"] if t["category"] == "income"]
    assert any(t["is_anomaly"] for t in salary)
    assert all(t["reason"] == {"kind": "monthly", "months": 4} for t in salary if t["is_anomaly"])
