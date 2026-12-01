"""Numeric field parsing and presentation shared by the local calculators."""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext
import re

from pdfer.developer.model import field_spec


def number(key, label, default="", hint=""):
    return field_spec(key, label, "number", default, hint=hint)


def decimal_value(value, label="value", low=None, high=None):
    try:
        result = Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        raise ValueError(f"Enter a number for {label}.") from None
    if not result.is_finite() or abs(result.adjusted()) > 100 or len(result.as_tuple().digits) > 100:
        raise ValueError(f"Enter a finite number of reasonable magnitude for {label}.")
    if low is not None and result < Decimal(str(low)) or high is not None and result > Decimal(str(high)):
        raise ValueError(f"{label} is outside the supported range.")
    return result


def dec(v, key, low=None, high=None):
    return decimal_value(v.text(key), key, low, high)


def numbers(value):
    pieces = [x for x in re.split(r"[\s,;]+", value.strip()) if x]
    if not pieces or len(pieces) > 100000:
        raise ValueError("Enter between 1 and 100,000 numbers separated by spaces, commas or new lines.")
    return [decimal_value(x) for x in pieces]


def display(n, digits=10):
    if isinstance(n, Decimal):
        if not n:
            return "0"
        n = Decimal(format(n, f".{digits}g"))
        if -8 <= n.adjusted() < 18:
            fixed = format(n, "f")
            return fixed.rstrip("0").rstrip(".") if "." in fixed else fixed
    return format(n, f".{digits}g")


def money(value):
    amount = Decimal(str(value))
    if not amount.is_finite() or amount.adjusted() > 300:
        raise ValueError("This amount exceeds the supported calculation range.")
    with localcontext() as ctx:
        ctx.prec = max(28, amount.adjusted() + 5)
        return format(amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP), ".2f")
