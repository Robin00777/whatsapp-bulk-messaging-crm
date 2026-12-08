"""Standalone send worker: `python -m app.worker` (use with RUN_WORKER_IN_API=false in production)."""
import logging

from app.db import SessionLocal
from app.services.sender import worker_loop

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    worker_loop(SessionLocal)
