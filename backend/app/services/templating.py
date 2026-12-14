"""Turn a stored Meta template + variable mapping + contact into a Cloud API payload."""
import re

from app.models import Contact, Template

VAR_RE = re.compile(r"\{\{\s*([A-Za-z0-9_]+)\s*\}\}")
MEDIA_FORMATS = {"IMAGE", "VIDEO", "DOCUMENT"}


class TemplateError(ValueError):
    pass


def _comp(template: Template, ctype: str) -> dict | None:
    for c in template.components or []:
        if c.get("type", "").upper() == ctype:
            return c
    return None


def _ordered_vars(text: str) -> list[str]:
    seen: list[str] = []
    for v in VAR_RE.findall(text or ""):
        if v not in seen:
            seen.append(v)
    return seen


def template_slots(template: Template) -> dict:
    """Describe what a campaign must fill: variable keys + whether header media is needed."""
    slots: list[dict] = []
    header = _comp(template, "HEADER")
    header_media = None
    if header:
        fmt = header.get("format", "TEXT").upper()
        if fmt in MEDIA_FORMATS:
            header_media = fmt
        else:
            for v in _ordered_vars(header.get("text", "")):
                slots.append({"key": f"header.{v}", "label": f"Header {{{{{v}}}}}"})
    body = _comp(template, "BODY")
    if body:
        for v in _ordered_vars(body.get("text", "")):
            slots.append({"key": f"body.{v}", "label": f"Body {{{{{v}}}}}"})
    buttons = _comp(template, "BUTTONS")
    if buttons:
        for i, b in enumerate(buttons.get("buttons", [])):
            if b.get("type", "").upper() == "URL" and VAR_RE.search(b.get("url", "")):
                slots.append({"key": f"button.{i}", "label": f"Button {i + 1} URL suffix"})
    return {"variables": slots, "header_media": header_media}


def resolve_value(spec: dict | None, contact: Contact) -> str:
    spec = spec or {}
    kind, value = spec.get("type", "text"), spec.get("value", "")
    out = ""
    if kind == "field":
        if value in ("name", "phone", "email"):
            out = getattr(contact, value) or ""
        elif value.startswith("custom:"):
            out = str((contact.custom_fields or {}).get(value[7:], "") or "")
    else:
        out = str(value or "")
    out = out.strip() or str(spec.get("fallback", "") or "").strip()
    # Meta rejects newlines/tabs and >4 consecutive spaces inside parameters
    out = re.sub(r"[\n\t]+", " ", out)
    out = re.sub(r" {4,}", "   ", out)
    return out


def build_components(template: Template, mapping: dict, contact: Contact,
                     header_media_url: str = "") -> tuple[list, str]:
    """Return (components payload for Cloud API, human-readable rendered text)."""
    named = (template.parameter_format or "").upper() == "NAMED"
    components: list = []
    rendered: list[str] = []

    def params_for(prefix: str, text: str) -> tuple[list, str]:
        params, out = [], text or ""
        for v in _ordered_vars(text):
            val = resolve_value(mapping.get(f"{prefix}.{v}"), contact)
            if not val:
                raise TemplateError(f"Variable {{{{{v}}}}} in {prefix} is empty for {contact.phone}")
            p = {"type": "text", "text": val}
            if named:
                p["parameter_name"] = v
            params.append(p)
            out = re.sub(r"\{\{\s*" + re.escape(v) + r"\s*\}\}", val, out)
        return params, out

    header = _comp(template, "HEADER")
    if header:
        fmt = header.get("format", "TEXT").upper()
        if fmt in MEDIA_FORMATS:
            if not header_media_url:
                raise TemplateError(f"This template needs a header {fmt.lower()}")
            key = fmt.lower()
            stored = header_media_url.startswith("media:")  # our own upload, see services/media.py
            if stored and key != "image":
                raise TemplateError(f"This template needs a {key} link, not an image")
            media: dict = {"id" if stored else "link": header_media_url}
            if key == "document":
                media["filename"] = header_media_url.rsplit("/", 1)[-1][:100] or "document.pdf"
            components.append({"type": "header", "parameters": [{"type": key, key: media}]})
            rendered.append(f"[{fmt.lower()}]")
        else:
            params, text = params_for("header", header.get("text", ""))
            if params:
                components.append({"type": "header", "parameters": params})
            if text:
                rendered.append(f"*{text}*")

    body = _comp(template, "BODY")
    if body:
        params, text = params_for("body", body.get("text", ""))
        if params:
            components.append({"type": "body", "parameters": params})
        rendered.append(text)

    footer = _comp(template, "FOOTER")
    if footer and footer.get("text"):
        rendered.append(f"_{footer['text']}_")

    buttons = _comp(template, "BUTTONS")
    if buttons:
        labels = []
        for i, b in enumerate(buttons.get("buttons", [])):
            labels.append(f"[{b.get('text', '')}]")
            if b.get("type", "").upper() == "URL" and VAR_RE.search(b.get("url", "")):
                val = resolve_value(mapping.get(f"button.{i}"), contact)
                if not val:
                    raise TemplateError(f"Button {i + 1} URL variable is empty")
                components.append({"type": "button", "sub_type": "url", "index": str(i),
                                   "parameters": [{"type": "text", "text": val}]})
        if labels:
            rendered.append(" ".join(labels))

    return components, "\n".join(rendered)
