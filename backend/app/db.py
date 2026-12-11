from collections.abc import Iterator

from sqlalchemy import create_engine, event
from sqlalchemy.pool import NullPool
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings


class Base(DeclarativeBase):
    pass


def make_engine(url: str):
    if url.startswith("sqlite"):
        engine = create_engine(url, connect_args={"check_same_thread": False, "timeout": 30})

        @event.listens_for(engine, "connect")
        def _pragmas(conn, _):  # pragma: no cover - sqlite tuning
            cur = conn.cursor()
            cur.execute("PRAGMA journal_mode=WAL")
            cur.execute("PRAGMA foreign_keys=ON")
            cur.close()

        return engine
    # prepare_threshold=None: required by PgBouncer/Supabase transaction pooler (port 6543)
    args = {"connect_args": {"prepare_threshold": None}}
    if get_settings().is_serverless:
        # each serverless invocation is short-lived: don't keep idle connections around
        return create_engine(url, poolclass=NullPool, **args)
    return create_engine(url, pool_pre_ping=True, pool_size=10, max_overflow=20, **args)


engine = make_engine(get_settings().database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
