"""CSV / Excel parsing and bulk contact upsert."""
import csv
import io
import re
from datetime import datetime

from openpyxl import load_workbook
from sqlalchemy import insert, select
from sqlalchemy.orm import Session

from app.models import Contact, utcnow
from app.services.phone import normalize_phone

TRUTHY = {"1", "yes", "y", "true", "opted in", "optin", "opt-in", "subscribed", "haan", "ha"}


class ImportFileError(ValueError):
    pass


def parse_tags(value: str | list | None) -> list[str]:
    if not value:
        return []
    items = value if isinstance(value, list) else re.split(r"[,;|]", str(value))
    out: list[str] = []
    for t in items:
        t = str(t).strip().lower()[:50]
        if t and t not in out:
            out.append(t)
    return out


def tags_to_db(tags: list[str]) -> str:
    return f",{','.join(tags)}," if tags else ""


def tags_from_db(value: str) -> list[str]:
    return [t for t in (value or "").split(",") if t]


def _cell(v) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    if isinstance(v, datetime):
        return v.isoformat()
    return str(v).strip()


def read_table(filename: str, content: bytes) -> tuple[list[str], list[list[str]]]:
    """Return (headers, rows). Supports .csv and .xlsx."""
    name = filename.lower()
    if name.endswith(".csv") or name.endswith(".txt"):
        for enc in ("utf-8-sig", "utf-16", "cp1252"):
            try:
                text = content.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        else:
            raise ImportFileError("Could not read the CSV file encoding")
        try:
            dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t|")
        except csv.Error:
            dialect = csv.excel
        rows = [[c.strip() for c in r] for r in csv.reader(io.StringIO(text), dialect)]
    elif name.endswith(".xlsx") or name.endswith(".xlsm"):
        try:
            wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        except Exception as e:  # openpyxl raises many types
            raise ImportFileError("This is not a valid .xlsx file") from e
        ws = wb.worksheets[0]
        rows = [[_cell(c) for c in r] for r in ws.iter_rows(values_only=True)]
        wb.close()
    else:
        raise ImportFileError("Upload a .csv or .xlsx file (old .xls: open in Excel and Save As .xlsx)")

    rows = [r for r in rows if any(c for c in r)]
    if not rows:
        raise ImportFileError("The file is empty")
    headers = [h or f"Column {i + 1}" for i, h in enumerate(rows[0])]
    width = len(headers)
    body = [(r + [""] * width)[:width] for r in rows[1:]]
    return headers, body


def guess_mapping(headers: list[str]) -> dict:
    lower = [h.lower() for h in headers]

    def find(*keys):
        for k in keys:
            for i, h in enumerate(lower):
                if k in h:
                    return headers[i]
        return None

    return {
        "phone": find("phone", "mobile", "whatsapp", "number", "contact no", "cell"),
        "name": find("name", "customer"),
        "email": find("email", "e-mail"),
        "tags": find("tag", "group"),
        "opt_in": find("opt", "consent", "subscribed"),
    }


def import_contacts(db: Session, tenant_id: int, default_cc: str, headers: list[str], rows: list[list[str]],
                    mapping: dict, extra_tags: list[str], mark_opted_in: bool, consent_source: str,
                    update_existing: bool) -> dict:
    idx = {h: i for i, h in enumerate(headers)}
    phone_col = mapping.get("phone")
    if phone_col not in idx:
        raise ImportFileError("Choose which column has the phone number")

    def col(row, key):
        c = mapping.get(key)
        return row[idx[c]].strip() if c in idx else ""

    custom_cols = [c for c in (mapping.get("custom") or []) if c in idx]
    existing = {p: cid for p, cid in db.execute(select(Contact.phone, Contact.id).where(Contact.tenant_id == tenant_id))}
    now = utcnow()
    seen: set[str] = set()
    new_rows: list[dict] = []
    stats = {"total_rows": len(rows), "imported": 0, "updated": 0, "duplicates": 0, "invalid": 0}

    for row in rows:
        phone = normalize_phone(row[idx[phone_col]], default_cc)
        if not phone:
            stats["invalid"] += 1
            continue
        if phone in seen:
            stats["duplicates"] += 1
            continue
        seen.add(phone)
        tags = parse_tags(col(row, "tags")) + [t for t in extra_tags if t not in parse_tags(col(row, "tags"))]
        opt_val = col(row, "opt_in").lower()
        opted_in = mark_opted_in or (opt_val in TRUTHY)
        custom = {c: row[idx[c]] for c in custom_cols if row[idx[c]]}
        rec = {"name": col(row, "name")[:200], "email": col(row, "email")[:255]}

        if phone in existing:
            if not update_existing:
                stats["duplicates"] += 1
                continue
            c = db.get(Contact, existing[phone])
            if rec["name"]:
                c.name = rec["name"]
            if rec["email"]:
                c.email = rec["email"]
            c.tags = tags_to_db(parse_tags(tags_from_db(c.tags) + tags))
            c.custom_fields = {**(c.custom_fields or {}), **custom}
            if opted_in and not c.opted_out and not c.opted_in:
                c.opted_in, c.consent_source, c.consent_at = True, consent_source[:200], now
            stats["updated"] += 1
            continue

        new_rows.append({
            "tenant_id": tenant_id, "phone": phone, **rec, "tags": tags_to_db(tags), "custom_fields": custom,
            "opted_in": opted_in, "opted_out": False, "consent_source": consent_source[:200] if opted_in else "",
            "consent_at": now if opted_in else None, "unread_count": 0, "created_at": now,
        })

    for i in range(0, len(new_rows), 1000):
        db.execute(insert(Contact), new_rows[i:i + 1000])
    stats["imported"] = len(new_rows)
    return stats
