"""Generate type and spacing tokens together with their preview measurements."""

import re
from pdfer.developer.model import Tool, choice, field_spec as field, table


RATIOS = {
    "Minor second": 16 / 15,
    "Major second": 9 / 8,
    "Minor third": 1.2,
    "Major third": 1.25,
    "Perfect fourth": 4 / 3,
    "Augmented fourth": 2**0.5,
    "Perfect fifth": 1.5,
    "Golden ratio": (1 + 5**0.5) / 2,
}
BASE = field("base", "Base size (px)", "number", 16)
ROOT = field("root", "Root font size (px per rem)", "number", 16)
UNIT = choice("unit", "CSS unit", ["rem", "px"])


def css_scale(v, prefix, names, sizes):
    root = v.number("root", 1, 256)
    unit = v.text("unit")
    rows = []
    lines = []
    for name, px in zip(names, sizes, strict=True):
        prop = "--" + prefix + "-" + name
        rem = px / root
        value = round(rem if unit == "rem" else px, 5)
        lines.append(f"  {prop}: {value:g}{unit};")
        rows.append([prop, round(px, 3), round(rem, 5)])
    return {**table(["CSS token", "px", "rem"], rows), "text": ":root {\n" + "\n".join(lines) + "\n}"}


def type_scale(v):
    base = v.number("base", 1, 256)
    ratio = v.number("ratio", 1.01, 3) if v.text("preset") == "Custom" else RATIOS[v.text("preset")]
    lo = v.number("down", 0, 6, integer=True)
    hi = v.number("up", 0, 10, integer=True)
    names = {-1: "sm", -2: "xs", 0: "base", 1: "lg", 2: "xl"}
    steps = range(-lo, hi + 1)
    return css_scale(
        v,
        "text",
        [names.get(i) or (str(-i - 1) + "xs" if i < 0 else str(i - 1) + "xl") for i in steps],
        [base * ratio**i for i in steps],
    )


def spacing(v):
    base = v.number("base", 0.1, 256)
    try:
        parts = re.split(r"[\s,]+", v.text("steps").strip())
        factors = sorted(set(float(part) for part in parts))
    except ValueError:
        raise ValueError("Enter spacing multipliers separated by commas or spaces.") from None
    if not factors or len(factors) > 64 or any(not 0 <= k <= 1000 for k in factors):
        raise ValueError("Use 1–64 distinct multipliers between 0 and 1000.")
    return css_scale(v, "space", [f"{k:g}".replace(".", "-") for k in factors], [base * k for k in factors])


TOOLS = [
    Tool(
        "type-scale",
        "Type Scale",
        type_scale,
        [
            BASE,
            ROOT,
            choice("preset", "Scale ratio", [*RATIOS, "Custom"], "Major third"),
            field("ratio", "Custom ratio", "number", 1.25),
            field("down", "Steps smaller than base", "number", 2),
            field("up", "Steps larger than base", "number", 5),
            UNIT,
        ],
        "Generate type scale",
        live=True,
    ),
    Tool(
        "spacing-calculator",
        "Spacing Calculator",
        spacing,
        [
            field("base", "Base spacing (px)", "number", 4),
            ROOT,
            field("steps", "Spacing multipliers", default="0, 0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24"),
            UNIT,
        ],
        "Generate spacing tokens",
        live=True,
    ),
]
