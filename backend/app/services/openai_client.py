"""Small client for the OpenAI API (chat + embeddings)."""
import json

import httpx

from app.config import get_settings

BASE = "https://api.openai.com/v1"


class AIError(Exception):
    """`message` is safe to show to the business owner."""

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


def _post(key: str, path: str, body: dict, timeout: float) -> dict:
    try:
        r = httpx.post(f"{BASE}/{path}", headers={"Authorization": f"Bearer {key}"}, json=body, timeout=timeout)
    except httpx.HTTPError as e:
        raise AIError("Could not reach OpenAI. Try again in a minute.") from e
    if r.status_code < 400:
        return r.json()
    try:
        err = r.json().get("error") or {}
    except ValueError:
        err = {}
    if r.status_code == 401:
        raise AIError("OpenAI rejected the API key. Check that it is correct and active.")
    if err.get("code") == "insufficient_quota":
        raise AIError("The OpenAI account has no credit left. Add credit at platform.openai.com.")
    if r.status_code == 429:
        raise AIError("OpenAI is limiting requests right now. Try again in a minute.")
    if err.get("code") == "model_not_found" or r.status_code == 404:
        raise AIError(f"This OpenAI account can't use the model \"{body.get('model')}\". Choose another model.")
    raise AIError(f"OpenAI error: {str(err.get('message') or r.status_code)[:300]}")


def embed(key: str, texts: list[str], dimensions: int) -> list[list[float]]:
    out: list[list[float]] = []
    for i in range(0, len(texts), 100):
        data = _post(key, "embeddings", {"model": get_settings().openai_embedding_model, "input": texts[i:i + 100],
                                         "dimensions": dimensions}, timeout=20)
        out += [d["embedding"] for d in sorted(data["data"], key=lambda d: d["index"])]
    return out


def chat_json(key: str, model: str, messages: list[dict], schema: dict, timeout: float = 25) -> tuple[dict, int, int]:
    """Chat completion constrained to a JSON schema. Returns (object, tokens in, tokens out)."""
    data = _post(key, "chat/completions", {
        "model": model, "messages": messages, "max_completion_tokens": 2000,
        "response_format": {"type": "json_schema", "json_schema": {"name": "reply", "strict": True, "schema": schema}},
    }, timeout)
    usage = data.get("usage") or {}
    try:
        obj = json.loads(data["choices"][0]["message"]["content"])
    except (KeyError, IndexError, TypeError, ValueError) as e:
        raise AIError("OpenAI returned an unusable answer") from e
    return obj, int(usage.get("prompt_tokens") or 0), int(usage.get("completion_tokens") or 0)


def list_chat_models(key: str) -> list[str]:
    try:
        r = httpx.get(f"{BASE}/models", headers={"Authorization": f"Bearer {key}"}, timeout=15)
    except (httpx.HTTPError, UnicodeError) as e:
        raise AIError("Could not reach OpenAI. Check the key and try again.") from e
    if r.status_code == 401:
        raise AIError("OpenAI rejected the API key. Check that it is correct and active.")
    if r.status_code >= 400:
        raise AIError("OpenAI did not return the list of models")
    skip = ("audio", "realtime", "image", "transcribe", "tts", "search", "instruct", "codex")
    return sorted(m["id"] for m in r.json().get("data", [])
                  if m["id"].startswith("gpt-") and not any(s in m["id"] for s in skip))
