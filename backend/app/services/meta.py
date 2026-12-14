"""Thin client for the official Meta WhatsApp Cloud API (graph.facebook.com)."""
from dataclasses import dataclass

import httpx

from app.config import get_settings

# Meta error codes that are temporary and worth retrying.
RETRYABLE_CODES = {1, 2, 4, 17, 341, 80007, 130429, 131000, 131016, 131048, 131056, 133004}


class MetaError(Exception):
    def __init__(self, message: str, code: int | None = None, http_status: int | None = None):
        super().__init__(message)
        self.message = message
        self.code = code
        self.http_status = http_status

    @property
    def retryable(self) -> bool:
        if self.http_status is None:  # network error / timeout
            return True
        if self.http_status == 429 or self.http_status >= 500:
            return True
        return self.code in RETRYABLE_CODES


# Shared so a campaign reuses connections instead of a new TLS handshake per message. Thread-safe.
_http = httpx.Client(limits=httpx.Limits(max_connections=100, max_keepalive_connections=50))


@dataclass
class MetaClient:
    access_token: str
    phone_number_id: str
    waba_id: str = ""
    timeout: float = 20.0

    @property
    def base(self) -> str:
        return f"https://graph.facebook.com/{get_settings().meta_graph_version}"

    def _request(self, method: str, path: str, headers: dict | None = None, **kwargs) -> dict:
        headers = {"Authorization": f"Bearer {self.access_token}", **(headers or {})}
        try:
            r = _http.request(method, f"{self.base}/{path}", headers=headers, timeout=self.timeout, **kwargs)
        except httpx.HTTPError as e:
            raise MetaError(f"Network error talking to Meta: {e}") from e
        try:
            data = r.json()
        except ValueError:
            data = {}
        if r.status_code >= 400 or "error" in data:
            err = data.get("error", {}) if isinstance(data, dict) else {}
            msg = err.get("error_user_msg") or err.get("message") or f"HTTP {r.status_code}"
            details = (err.get("error_data") or {}).get("details")
            if details:
                msg = f"{msg}: {details}"
            raise MetaError(msg, code=err.get("code"), http_status=r.status_code)
        return data

    # --- messaging -----------------------------------------------------
    def send_template(self, to: str, name: str, language: str, components: list) -> str:
        template: dict = {"name": name, "language": {"code": language}}
        if components:
            template["components"] = components
        body = {"messaging_product": "whatsapp", "recipient_type": "individual", "to": to,
                "type": "template", "template": template}
        data = self._request("POST", f"{self.phone_number_id}/messages", json=body)
        return data["messages"][0]["id"]

    def send_text(self, to: str, text: str) -> str:
        body = {"messaging_product": "whatsapp", "recipient_type": "individual", "to": to,
                "type": "text", "text": {"preview_url": True, "body": text}}
        data = self._request("POST", f"{self.phone_number_id}/messages", json=body)
        return data["messages"][0]["id"]

    def mark_read(self, wa_message_id: str) -> None:
        self._request("POST", f"{self.phone_number_id}/messages",
                      json={"messaging_product": "whatsapp", "status": "read", "message_id": wa_message_id})

    # --- account -------------------------------------------------------
    def phone_info(self) -> dict:
        return self._request("GET", self.phone_number_id, params={
            "fields": "display_phone_number,verified_name,quality_rating,whatsapp_business_manager_messaging_limit,throughput"})

    def subscribe_app(self) -> None:
        """Subscribe our Meta app to this WABA so its webhooks reach the platform."""
        self._request("POST", f"{self.waba_id}/subscribed_apps")

    def pricing_analytics(self, start: int, end: int) -> list[dict]:
        """Real cost + volume per day and category, in the WABA's currency."""
        field = (f"pricing_analytics.start({start}).end({end}).granularity(DAILY)"
                 '.metric_types(["COST","VOLUME"]).dimensions(["PRICING_CATEGORY","PRICING_TYPE"])')
        data = self._request("GET", self.waba_id, params={"fields": field}).get("pricing_analytics", {})
        return [p for d in data.get("data", []) for p in d.get("data_points", [])]

    def waba_status(self) -> dict:
        return self._request("GET", self.waba_id, params={"fields": "currency,health_status"})

    # --- templates -----------------------------------------------------
    def list_templates(self) -> list[dict]:
        out: list[dict] = []
        params = {"limit": 100, "fields": "id,name,language,status,category,components,parameter_format,rejected_reason"}
        path = f"{self.waba_id}/message_templates"
        while True:
            data = self._request("GET", path, params=params)
            out.extend(data.get("data", []))
            after = data.get("paging", {}).get("cursors", {}).get("after")
            if not after or not data.get("paging", {}).get("next"):
                return out
            params = {**params, "after": after}

    def upload_header_example(self, data: bytes, mime: str, name: str) -> str:
        """Upload the sample image Meta reviews with a template. Returns the header handle."""
        app_id = self._request("GET", "app", params={"fields": "id"})["id"]
        session = self._request("POST", f"{app_id}/uploads", params={
            "file_name": name, "file_length": len(data), "file_type": mime})["id"]
        return self._request("POST", session, headers={"Authorization": f"OAuth {self.access_token}", "file_offset": "0"},
                             content=data)["h"]

    def upload_media(self, data: bytes, mime: str, name: str) -> str:
        """Upload an image for sending. Returns a media id (valid for 30 days on this number)."""
        return self._request("POST", f"{self.phone_number_id}/media", data={"messaging_product": "whatsapp", "type": mime},
                             files={"file": (name, data, mime)})["id"]

    def create_template(self, payload: dict) -> dict:
        return self._request("POST", f"{self.waba_id}/message_templates", json=payload)
