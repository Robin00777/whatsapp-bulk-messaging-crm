import re

_NON_DIGIT = re.compile(r"\D")


def normalize_phone(raw: object, default_cc: str = "91") -> str | None:
    """Return E.164 digits without '+', or None if it can't be a valid mobile number.

    Handles: '+91 98765 43210', '919876543210', '09876543210', '9876543210',
    '0091...', Excel floats like 9876543210.0.
    """
    if raw is None:
        return None
    if isinstance(raw, float):
        if raw != raw:  # NaN
            return None
        raw = str(int(raw))
    s = str(raw).strip()
    if not s:
        return None
    if s.endswith(".0") and s[:-2].isdigit():
        s = s[:-2]
    has_plus = s.startswith("+")
    digits = _NON_DIGIT.sub("", s)
    if not digits:
        return None
    if digits.startswith("00"):
        digits = digits[2:]
        has_plus = True
    if not has_plus:
        local = digits.lstrip("0")
        if default_cc == "91" and len(local) == 10:
            digits = default_cc + local
        elif digits.startswith("0"):
            digits = default_cc + local
        elif not digits.startswith(default_cc) and len(digits) <= 10:
            digits = default_cc + digits
    if default_cc == "91" and digits.startswith("91") and len(digits) == 12 and digits[2] not in "6789":
        return None
    if not 8 <= len(digits) <= 15:
        return None
    return digits
