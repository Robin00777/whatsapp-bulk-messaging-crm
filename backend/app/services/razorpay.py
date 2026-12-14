"""Online top-up of the wallet through Razorpay (optional: needs the platform owner's keys)."""
import hashlib
import hmac

import httpx

from app.config import get_settings

BASE = "https://api.razorpay.com/v1"


class PaymentError(Exception):
    pass


def configured() -> bool:
    s = get_settings()
    return bool(s.razorpay_key_id and s.razorpay_key_secret)


def _call(method: str, path: str, body: dict | None = None) -> dict:
    s = get_settings()
    try:
        r = httpx.request(method, f"{BASE}/{path}", json=body, auth=(s.razorpay_key_id, s.razorpay_key_secret), timeout=20)
        data = r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise PaymentError("Could not reach Razorpay. Try again in a minute.") from e
    if r.status_code >= 400:
        raise PaymentError(f"Razorpay: {(data.get('error') or {}).get('description') or r.status_code}")
    return data


def create_order(paise: int, receipt: str) -> str:
    return _call("POST", "orders", {"amount": paise, "currency": "INR", "receipt": receipt})["id"]


def get_payment(payment_id: str) -> dict:
    return _call("GET", f"payments/{payment_id}")


def _hmac(secret: str, body: bytes) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def checkout_signature_ok(order_id: str, payment_id: str, signature: str) -> bool:
    secret = get_settings().razorpay_key_secret
    return bool(secret) and hmac.compare_digest(_hmac(secret, f"{order_id}|{payment_id}".encode()).encode(),
                                                signature.encode())


def webhook_signature_ok(body: bytes, signature: str) -> bool:
    secret = get_settings().razorpay_webhook_secret
    return bool(secret) and hmac.compare_digest(_hmac(secret, body).encode(), signature.encode())
