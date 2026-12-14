import os
from functools import lru_cache

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "WhatsApp SaaS"
    environment: str = "development"  # development | production
    database_url: str = "sqlite:///./dev.db"

    # Security
    secret_key: str = "change-me-in-production-please-32chars"
    encryption_key: str = ""  # Fernet key, see README
    session_hours: int = 24 * 7
    cookie_secure: bool = False
    cors_origins: str = "http://localhost:3000"

    # Meta / WhatsApp Cloud API
    meta_graph_version: str = "v21.0"
    meta_app_secret: str = ""
    meta_verify_token: str = ""

    # Worker
    run_worker_in_api: bool = True
    worker_poll_seconds: float = 1.0
    worker_batch_size: int = 200
    max_send_attempts: int = 5
    # Serverless (Vercel): a cron calls /api/cron/send; it sends for this many seconds per call
    cron_secret: str = ""
    cron_run_seconds: int = 45

    # AI chatbot (OpenAI). Platform key is optional: a business can also use its own key.
    openai_api_key: str = ""
    openai_model: str = "gpt-5.4-mini"
    openai_embedding_model: str = "text-embedding-3-small"

    # Wallet top-up through Razorpay (optional)
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""

    # Uploads
    max_upload_mb: int = 20

    # First super admin (created on startup if no super admin exists)
    superadmin_email: str = ""
    superadmin_password: str = ""

    @field_validator("database_url")
    @classmethod
    def _use_psycopg3(cls, v: str) -> str:
        # Supabase/Heroku style URLs (postgres://, postgresql://) -> installed psycopg v3 driver
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+psycopg://" + v[len(prefix):]
        return v

    @property
    def is_serverless(self) -> bool:
        return bool(os.environ.get("VERCEL"))

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")


@lru_cache
def get_settings() -> Settings:
    return Settings()
