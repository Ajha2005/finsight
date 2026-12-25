"""
Write the sample statement the web app opens with, and its analysis.

    python -m scripts.make_sample

Every payment is made up. The analysis is the real output of the pipeline, saved
as JSON so the sample opens at once even when the server is asleep.
"""
import csv
import io
import json
import random
from datetime import date, timedelta
from pathlib import Path

from app.services.analysis import analyze_csv

PUBLIC = Path(__file__).resolve().parent.parent / "public"
START, END = date(2026, 8, 1), date(2026, 11, 30)

# description, chance per day, lowest and highest amount
HABITS = [
    ("UPI SWIGGY ORDER", 0.30, 180, 620),
    ("UPI ZOMATO ORDER", 0.20, 200, 700),
    ("STARBUCKS COFFEE", 0.10, 260, 480),
    ("BLINKIT GROCERY", 0.22, 150, 900),
    ("BIGBASKET ORDER", 0.09, 700, 2100),
    ("UBER RIDE", 0.28, 90, 480),
    ("DELHI METRO RECHARGE", 0.05, 200, 500),
    ("HP PETROL PUMP", 0.05, 500, 1500),
    ("AMAZON PURCHASE", 0.11, 250, 2400),
    ("MYNTRA FASHION", 0.04, 800, 2600),
    ("APOLLO PHARMACY", 0.05, 120, 900),
    ("BOOKMYSHOW TICKETS", 0.04, 300, 900),
    ("ATM WITHDRAWAL", 0.03, 1000, 3000),
]
# description, day of the month, amount
MONTHLY = [
    ("SALARY CREDIT", 1, 68000),
    ("HOUSE RENT TRANSFER", 3, -18000),
    ("AIRTEL BROADBAND BILL", 6, -943),
    ("NETFLIX SUBSCRIPTION", 9, -499),
    ("SPOTIFY PREMIUM", 12, -119),
    ("ELECTRICITY BILL", 15, None),
    ("JIO RECHARGE", 21, -349),
]
ONE_OFFS = [
    (date(2026, 8, 22), "AMAZON REFUND", 1299),
    (date(2026, 9, 17), "AMAZON PURCHASE HEADPHONES", -24990),
    (date(2026, 10, 4), "UDEMY COURSE", -499),
    (date(2026, 10, 24), "UPI ZOMATO PARTY ORDER", -6840),
    (date(2026, 10, 30), "MYNTRA FASHION DIWALI", -11450),
    (date(2026, 11, 14), "ATM WITHDRAWAL", -20000),
    (date(2026, 11, 21), "APOLLO HOSPITAL", -9300),
]


def make_rows() -> list[tuple[date, str, float]]:
    rng = random.Random(7)
    rows = list(ONE_OFFS)
    day = START
    while day <= END:
        for name, when, amount in MONTHLY:
            if day.day == when:
                rows.append((day, name, amount or -rng.randrange(900, 2300)))
        for name, chance, low, high in HABITS:
            if rng.random() < chance * (1.35 if day.weekday() >= 5 else 1):
                step = 500 if name.startswith("ATM") else 1
                rows.append((day, name, -rng.randrange(low, high + 1, step)))
        day += timedelta(days=1)
    return sorted(rows, key=lambda r: r[0])


def main():
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(["Date", "Description", "Amount"])
    writer.writerows([d.isoformat(), name, f"{amount:.2f}"] for d, name, amount in make_rows())
    text = out.getvalue()
    (PUBLIC / "sample-statement.csv").write_text(text)

    result = analyze_csv(text.encode())
    (PUBLIC / "sample.json").write_text(json.dumps(result, separators=(",", ":")))
    flagged = [t for t in result["transactions"] if t["is_anomaly"]]
    print(f"{len(result['transactions'])} payments, {len(flagged)} flagged")
    for t in flagged:
        print(t["date"], t["description"], t["amount"], t["category"], t["anomaly_score"], t["reason"])


if __name__ == "__main__":
    main()
