# FinSight

> Drop in a bank statement and find the payment that doesn't belong. FinSight sorts every
> payment into a category, marks the unusual ones with machine learning, and serves it all
> through a web app and a REST API with automated weekly reports.

**Live: [finsight-chi-green.vercel.app](https://finsight-chi-green.vercel.app)**

![CI](https://github.com/Ajha2005/finsight/actions/workflows/ci.yml/badge.svg)

---

## What it does

Most people have no idea where their money goes. FinSight solves this by:

- Ingesting raw bank statement CSVs and cleaning messy real-world data
- Auto-categorizing every transaction (food, transport, groceries, etc.) using TF-IDF + keyword ML
- Detecting unusual spending with **Isolation Forest** — an unsupervised ML algorithm
- Exposing everything through a clean, versioned, authenticated REST API
- Running **automated weekly reports** and **anomaly alerts** via email on a schedule
- Full **CI/CD pipeline** that runs tests on every push

---

## Web app

The web app is in `public/`: plain HTML, CSS and JavaScript, with no build step.

- **Every payment is one dot.** Switch between date, category and how unusual it is, and the same dots move to their new places.
- **Marked payments** come with a plain reason, such as "14 times your typical shopping payment". Say one is fine and it stays that way.
- **Where it went and week by week**, with a report for each week. Categories can be corrected in the table and downloaded as CSV.
- **Nothing is stored on the server.** `POST /api/v1/analyze` reads the file in memory and returns the result, which stays in the visitor's browser.
- **Most bank exports work as they are**: separate debit and credit columns, `Narration` or `Particulars`, `1,200.00 Dr`, and account details above the table.

The reasons come from comparing a payment with the rest of the statement. Isolation Forest itself gives only a score.

### Run it

```bash
pip install -r requirements.txt
uvicorn app.main:app --reload
```

Open http://localhost:8000. No database or settings are needed for the web app.

### Deploy it free on Vercel

Import the repository at [vercel.com/new](https://vercel.com/new) and deploy. There is nothing to configure.
The stored API needs `DATABASE_URL` and `API_KEY` as well. The APScheduler jobs below need a server that keeps running, so they stay off on Vercel, which uses its own cron for the weekly email.

### Weekly email

Visitors can ask for a report every Monday. It runs on free plans: Vercel Cron, Neon Postgres and a Gmail account.

- The address has to be confirmed first, and every email has an unsubscribe link.
- The server keeps the address and one week's totals, never the statement. The totals are deleted once emailed, and unsubscribing deletes the rest.
- Each new statement opened in the same browser gives the next Monday's report. With nothing new, no email is sent.

It stays hidden until these are set: a Postgres `DATABASE_URL` (a prefix, such as `FINSIGHT_DB_DATABASE_URL`, works too), `ALERT_EMAIL_FROM` (the Gmail address), `ALERT_EMAIL_PASSWORD` (a Google [app password](https://myaccount.google.com/apppasswords)) and `CRON_SECRET` (any long random text). Outside Vercel, also set `SITE_URL` and call `GET /api/v1/cron/weekly` once a day with `Authorization: Bearer <CRON_SECRET>`.

### The sample statement

`python -m scripts.make_sample` writes `public/sample-statement.csv` and its analysis. Every payment in it is made up. Run it again after changing the categorizer or the model.

---

## Architecture
```
CSV Upload → Parsing & Cleaning → ML Categorization → Anomaly Detection → PostgreSQL
                                                                               ↓
                                                                    REST API (FastAPI)
                                                                               ↓
                                                           APScheduler (background jobs)
                                                                               ↓
                                                                    Email Alerts & Reports
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| Web app | HTML, CSS, JavaScript, Canvas |
| API | FastAPI (Python) |
| Database | PostgreSQL + SQLAlchemy |
| ML | scikit-learn (TF-IDF, Isolation Forest) |
| Scheduler | APScheduler |
| Containers | Docker |
| CI/CD | GitHub Actions |
| Testing | pytest |

---

## API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/v1/health` | Health check |
| POST | `/api/v1/analyze` | Analyse a statement without storing it |
| POST | `/api/v1/transactions/upload` | Upload bank statement CSV |
| GET | `/api/v1/transactions` | List transactions (with filters) |
| GET | `/api/v1/transactions/{id}` | Get single transaction |
| GET | `/api/v1/transactions/anomalies/all` | Get flagged anomalies |
| GET | `/api/v1/insights` | Full financial summary |
| GET | `/api/v1/report/weekly` | Weekly financial report |
| DELETE | `/api/v1/transactions/all` | Delete all transactions |

> All endpoints except `/health`, `/analyze` and `/reports/...` require header: `x-api-key`

---

## Filters on `/transactions`

| Parameter | Type | Example |
|---|---|---|
| `category` | string | `food`, `groceries`, `transport` |
| `is_anomaly` | int | `1` = anomalies only |
| `date_from` | date | `2024-01-01` |
| `date_to` | date | `2024-01-31` |
| `min_amount` | float | `-500` |
| `max_amount` | float | `0` |

---

## ML Details

### Transaction Categorizer
- **Layer 1**: Keyword matching against curated category lists (fast, handles 80% of cases)
- **Layer 2**: TF-IDF cosine similarity fallback for unrecognized merchants
- Categories: food, groceries, transport, shopping, utilities, entertainment, health, income, and more

### Anomaly Detector
- Algorithm: **Isolation Forest** (unsupervised)
- Features: transaction amount, debit/credit flag, day of week, day of month, category
- Contamination rate: 5% (flags ~1 in 20 transactions as anomalous)
- Runs automatically after every CSV upload

---

## Automated Jobs

| Job | Schedule | What it does |
|---|---|---|
| Weekly Report | Every Monday 8:00 AM | Generates report and emails it |
| Anomaly Check | Every day 9:00 AM | Checks for anomalies and sends alert |

---

## Project Structure
```
finsight/
├── app/
│   ├── api/
│   │   ├── analyze.py         # Public endpoint for the web app
│   │   ├── reports.py         # Weekly email sign-up and sending
│   │   └── routes.py          # Stored API endpoints
│   ├── core/
│   │   └── config.py          # Settings from .env
│   ├── ml/
│   │   ├── categorizer.py     # TF-IDF transaction categorizer
│   │   └── anomaly.py         # Isolation Forest anomaly detector
│   ├── models/
│   │   └── transaction.py     # Database model
│   ├── schemas/
│   │   └── transaction.py     # API request/response schemas
│   ├── services/
│   │   ├── analysis.py        # In-memory statement analysis
│   │   ├── weekly_email.py    # Opt-in weekly email
│   │   ├── ingestion.py       # CSV parsing and storage
│   │   ├── report.py          # Weekly report generation
│   │   ├── scheduler.py       # APScheduler background jobs
│   │   └── email.py           # Email alerts
│   ├── main.py                # FastAPI app entry point
│   └── database.py            # DB connection and session
├── public/                    # The web app
├── scripts/
│   └── make_sample.py         # Writes the sample statement
├── tests/
│   ├── test_analyze.py        # Statement formats and /analyze
│   ├── test_weekly_email.py   # Weekly email
│   └── test_ingestion.py      # Stored API
├── .github/
│   └── workflows/
│       └── ci.yml             # GitHub Actions CI/CD
├── Dockerfile
├── docker-compose.yml
├── vercel.json
├── requirements-dev.txt       # Tests and migrations
└── requirements.txt
```
