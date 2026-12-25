from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    # The database, API key and email settings are only needed for the stored
    # API (/transactions, /insights, /report) and its scheduled jobs. The web
    # app uses /analyze, which works without any of them.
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

    class Config:
        env_file = ".env"


settings = Settings()
