import os

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    # The database, API key and email settings are only needed for the stored
    # API (/transactions, /insights, /report) and its scheduled jobs. The web
    # app uses /analyze, which works without any of them. The weekly email needs
    # the database, ALERT_EMAIL_FROM, ALERT_EMAIL_PASSWORD and CRON_SECRET.
    DATABASE_URL: str = ""
    API_KEY: str = ""
    POSTGRES_USER: str = ""
    POSTGRES_PASSWORD: str = ""
    POSTGRES_DB: str = ""
    ALERT_EMAIL_FROM: str = ""
    ALERT_EMAIL_TO: str = ""
    ALERT_EMAIL_PASSWORD: str = ""
    SMTP_HOST: str = "smtp.gmail.com"
    SMTP_PORT: int = 587
    CRON_SECRET: str = ""
    SITE_URL: str = ""

    @property
    def database_url(self) -> str:
        # Neon's Vercel integration can add a prefix, such as FINSIGHT_DB_DATABASE_URL
        prefixed = next((v for k, v in sorted(os.environ.items()) if k.endswith("_DATABASE_URL") and v), "")
        return (self.DATABASE_URL or prefixed).replace("postgres://", "postgresql://", 1)

    @property
    def site_url(self) -> str:
        # Never taken from the request, so a forged Host can't end up in an email
        host = os.getenv("VERCEL_PROJECT_PRODUCTION_URL")
        return self.SITE_URL.rstrip("/") or (f"https://{host}" if host else "")

    class Config:
        env_file = ".env"


settings = Settings()
