import io
import json

import pytest
from openpyxl import Workbook

from app.services.phone import normalize_phone


@pytest.mark.parametrize("raw,expected", [
    ("+91 98765 43210", "919876543210"),
    ("919876543210", "919876543210"),
    ("09876543210", "919876543210"),
    ("9876543210", "919876543210"),
    (9876543210.0, "919876543210"),
    ("9876543210.0", "919876543210"),
    ("0091 9876543210", "919876543210"),
    ("+1 415 555 2671", "14155552671"),
    ("12345", None),
    ("", None),
    ("abc", None),
    ("+91 12345 67890", None),  # Indian mobiles start 6-9
])
def test_normalize_phone(raw, expected):
    assert normalize_phone(raw, "91") == expected


def _csv(rows: list[list[str]]) -> bytes:
    return "\n".join(",".join(r) for r in rows).encode()


def test_csv_import_dedupes_and_counts(tenant_a):
    data = _csv([["Name", "Mobile", "City"],
                 ["Ravi", "9876543210", "Delhi"],
                 ["Ravi again", "+91 98765 43210", "Delhi"],   # duplicate in file
                 ["Bad", "123", "X"],                          # invalid
                 ["Sita", "8765432109", "Pune"]])
    p = tenant_a.post("/api/contacts/import/preview", files={"file": ("c.csv", data, "text/csv")}).json()
    assert p["suggested_mapping"]["phone"] == "Mobile" and p["total_rows"] == 4
    mapping = {"phone": "Mobile", "name": "Name", "custom": ["City"]}
    r = tenant_a.post("/api/contacts/import", files={"file": ("c.csv", data, "text/csv")},
                      data={"mapping": json.dumps(mapping), "tags": "diwali", "mark_opted_in": "true",
                            "consent_source": "store signup form"})
    assert r.status_code == 200, r.text
    assert (r.json()["imported"], r.json()["duplicates"], r.json()["invalid"]) == (2, 1, 1)
    items = tenant_a.get("/api/contacts?tag=diwali").json()["items"]
    assert {c["phone"] for c in items} == {"919876543210", "918765432109"}
    assert all(c["opted_in"] and c["consent_source"] == "store signup form" for c in items)
    assert items[0]["custom_fields"]["City"] in ("Delhi", "Pune")

    # re-import: existing contacts are updated, not duplicated
    r2 = tenant_a.post("/api/contacts/import", files={"file": ("c.csv", data, "text/csv")},
                       data={"mapping": json.dumps(mapping)})
    assert (r2.json()["imported"], r2.json()["updated"]) == (0, 2)
    assert tenant_a.get("/api/contacts").json()["total"] == 2
    assert len(tenant_a.get("/api/contacts/import/history").json()) == 2


def test_xlsx_import_large(tenant_a):
    wb = Workbook()
    ws = wb.active
    ws.append(["Customer Name", "Phone"])
    for i in range(20_000):
        ws.append([f"Cust {i}", 9000000000 + i])
    buf = io.BytesIO()
    wb.save(buf)
    r = tenant_a.post("/api/contacts/import", files={"file": ("big.xlsx", buf.getvalue(), "application/octet-stream")},
                      data={"mapping": json.dumps({"phone": "Phone", "name": "Customer Name"})})
    assert r.status_code == 200, r.text
    assert r.json()["imported"] == 20_000
    assert tenant_a.get("/api/contacts?page_size=1").json()["total"] == 20_000


def test_opt_in_requires_consent_source(tenant_a):
    r = tenant_a.post("/api/contacts/import", files={"file": ("c.csv", _csv([["Phone"], ["9876543210"]]), "text/csv")},
                      data={"mapping": json.dumps({"phone": "Phone"}), "mark_opted_in": "true"})
    assert r.status_code == 422


def test_rejects_bad_file_type(tenant_a):
    r = tenant_a.post("/api/contacts/import/preview", files={"file": ("x.pdf", b"%PDF", "application/pdf")})
    assert r.status_code == 422
