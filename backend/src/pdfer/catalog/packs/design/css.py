"""CSS component recipes; the same declarations power the live preview and copyable stylesheet."""

import math
import random
import re

from pdfer.developer.model import Tool, area, choice, field_spec as f
from pdfer.developer.packs.graphics import colored

from .backgrounds import css_sample, hex_color


def num(key, label, value):
    return f(key, label, "number", value)


def color(key, label, value):
    return f(key, label, "color", value)


def px(v, key, low=0, high=500):
    return f"{v.number(key, low, high):g}px"


def as_hex(v, key):
    return hex_color(colored(v.text(key)))


def mix(rgb, target, amount):
    return tuple(round(a + (b - a) * amount) for a, b in zip(rgb[:3], target[:3]))


def rgba(rgb, opacity):
    return f"rgba({rgb[0]}, {rgb[1]}, {rgb[2]}, {opacity:.3f})"


def gradient(v):
    stops = []
    for raw in v.text("stops").splitlines():
        if not raw.strip():
            continue
        match = re.fullmatch(r"(.+?)(?:\s+(\d+(?:\.\d+)?)%)?", raw.strip())
        if not match:
            raise ValueError("Enter a color and optional percentage on each line.")
        color_value = colored(match.group(1))
        if match.group(2) is not None and not 0 <= float(match.group(2)) <= 100:
            raise ValueError("Color stops must be from 0% to 100%.")
        stops.append((color_value, float(match.group(2)) if match.group(2) else None))
    if not 2 <= len(stops) <= 24:
        raise ValueError("Use between 2 and 24 color stops.")
    positions = [p for _, p in stops]
    if positions[0] is None:
        positions[0] = 0
    if positions[-1] is None:
        positions[-1] = 100
    fixed = 0
    for i, p in enumerate(positions[1:], 1):
        if p is None:
            continue
        if p < positions[fixed]:
            raise ValueError("Color stop positions must increase from top to bottom.")
        for j in range(fixed + 1, i):
            positions[j] = positions[fixed] + (p - positions[fixed]) * (j - fixed) / (i - fixed)
        fixed = i
    kind = v.text("kind")
    angle = v.number("angle", -360, 360)
    header = {
        "Linear": f"linear-gradient({angle:g}deg",
        "Radial": "radial-gradient(circle at center",
        "Conic": f"conic-gradient(from {angle:g}deg at center",
    }[kind]
    declaration = (
        header
        + ", "
        + ", ".join(
            (hex_color(c) if c[3] == 255 else rgba(c, c[3] / 255)) + f" {p:g}%"
            for (c, _), p in zip(stops, positions)
        )
        + ")"
    )
    return css_sample(".gradient", {"backgroundImage": declaration}, "Gradient", "surface")


def shadow(v):
    layers = []
    for raw in v.text("layers").splitlines():
        if not raw.strip():
            continue
        parts = raw.split()
        if len(parts) not in (6, 7) or len(parts) == 7 and parts[6].lower() != "inset":
            raise ValueError("Each layer needs x y blur spread HEX opacity%, with optional inset.")
        try:
            x, y, blur, spread = map(float, parts[:4])
            opacity = float(parts[5].rstrip("%")) / 100
        except ValueError:
            raise ValueError("Use numbers for offsets, blur, spread and opacity.") from None
        if (
            not all(math.isfinite(n) for n in (x, y, blur, spread, opacity))
            or max(abs(x), abs(y), abs(spread)) > 1000
            or not 0 <= blur <= 500
            or not 0 <= opacity <= 1
        ):
            raise ValueError(
                "Use offsets and spread within 1,000 px, blur up to 500 px and opacity from 0% to 100%."
            )
        layers.append(
            ("inset " if len(parts) == 7 else "")
            + f"{x:g}px {y:g}px {blur:g}px {spread:g}px "
            + rgba(colored(parts[4]), opacity)
        )
    if not 1 <= len(layers) <= 12:
        raise ValueError("Enter 1–12 shadow layers.")
    return css_sample(
        ".card", {"boxShadow": ", ".join(layers), "backgroundColor": as_hex(v, "surface")}, "Shadow"
    )


def radius(v):
    unit = v.text("unit")
    values = [v.number(k, 0, 100 if unit == "%" else 1000) for k in ("tl", "tr", "br", "bl")]
    return css_sample(
        ".rounded",
        {"borderRadius": " ".join(f"{n:g}{unit}" for n in values), "backgroundColor": as_hex(v, "surface")},
        "Corner radius",
    )


def text_shadow(v):
    mode = v.text("mode")
    color = colored(v.text("ink"))
    opacity = v.number("opacity", 0, 100) / 100
    x, y = v.number("x", -100, 100), v.number("y", -100, 100)
    blur = v.number("blur", 0, 100)
    count = 1 if mode == "Hard" else v.number("layers", 1, 24, integer=True)
    layers = []
    for i in range(1, count + 1):
        alpha = opacity if mode == "3D extrusion" else opacity * (1 - 0.6 * (i - 1) / max(count, 1))
        layers.append(
            f"{x * i:g}px {y * i:g}px {0 if mode in ('Hard', '3D extrusion') else blur * i:g}px "
            + rgba(color, alpha)
        )
    return css_sample(
        ".headline",
        {"textShadow": ", ".join(layers), "color": as_hex(v, "textcolor")},
        v.text("label")[:80] or "Headline",
        "text",
    )


def glass(v):
    tint = colored(v.text("tint"))
    opacity = v.number("opacity", 0, 100) / 100
    blur = px(v, "blur", 0, 120)
    styles = {
        "backgroundColor": rgba(tint, opacity),
        "backdropFilter": f"blur({blur})",
        "border": "1px solid rgba(255, 255, 255, 0.45)",
        "borderRadius": px(v, "radius"),
        "boxShadow": "0 10px 36px rgba(0, 0, 0, 0.16)",
    }
    return css_sample(".glass", styles, "Glass surface", "glass")


def neumorphism(v):
    base = colored(v.text("surface"))
    contrast = v.number("contrast", 1, 100) / 100
    light = hex_color(mix(base, (255, 255, 255), contrast))
    dark = hex_color(mix(base, (0, 0, 0), contrast * 0.68))
    distance = v.number("distance", 0, 100)
    blur = px(v, "blur", 0, 200)
    direction = v.text("direction")
    dx = distance * (-1 if "right" in direction else 1)
    dy = distance * (-1 if "Bottom" in direction else 1)
    mode = v.text("mode")
    inset = "inset " if mode == "Pressed" else ""
    styles = {
        "backgroundColor": hex_color(base),
        "borderRadius": px(v, "radius"),
        "boxShadow": f"{inset}{dx:g}px {dy:g}px {blur} {dark}, {inset}{-dx:g}px {-dy:g}px {blur} {light}",
    }
    if mode in ("Concave", "Convex"):
        order = (dark, light) if mode == "Concave" else (light, dark)
        styles["backgroundImage"] = (
            f"linear-gradient({math.degrees(math.atan2(dx, -dy)) % 360:g}deg, {order[0]}, {order[1]})"
        )
    return css_sample(".soft-surface", styles, mode, "soft")


def neo(v):
    base = as_hex(v, "surface")
    ink = as_hex(v, "ink")
    offset = v.number("offset", 0, 48)
    styles = {
        "backgroundColor": base,
        "color": ink,
        "border": px(v, "width", 1, 20) + " solid " + ink,
        "borderRadius": px(v, "radius"),
        "boxShadow": f"{offset:g}px {offset:g}px 0 {ink}",
        "transition": "transform 120ms, box-shadow 120ms",
    }
    return css_sample(
        ".hard-card",
        styles,
        "Press me",
        "button",
        {"transform": "translate(-1px, -1px)", "boxShadow": f"{offset + 1:g}px {offset + 1:g}px 0 {ink}"},
        {"transform": f"translate({offset:g}px, {offset:g}px)", "boxShadow": f"0 0 0 {ink}"},
    )


def button(v):
    base = colored(v.text("surface"))
    fg = as_hex(v, "ink")
    hx = hex_color(base)
    dark = hex_color(mix(base, (0, 0, 0), 0.20))
    mode = v.text("mode")
    styles = {
        "display": "inline-flex",
        "alignItems": "center",
        "justifyContent": "center",
        "font": "inherit",
        "fontWeight": "600",
        "padding": px(v, "vertical", 1, 80) + " " + px(v, "horizontal", 1, 120),
        "borderRadius": px(v, "radius"),
        "border": "2px solid transparent",
        "color": fg,
        "backgroundColor": hx,
        "cursor": "pointer",
        "transition": "background-color 140ms, transform 140ms, box-shadow 140ms",
    }
    hover = {"backgroundColor": dark}
    active = {"transform": "translateY(1px)"}
    if mode == "Outline":
        styles.update({"borderColor": hx, "color": hx, "backgroundColor": "transparent"})
        hover = {"backgroundColor": hx, "color": fg}
    elif mode == "Soft":
        styles.update({"backgroundColor": rgba(base, 0.14), "color": dark})
        hover = {"backgroundColor": rgba(base, 0.25)}
    elif mode == "Neo-brutal":
        styles.update({"borderColor": "#172024", "boxShadow": "4px 4px 0 #172024"})
        hover = {"transform": "translate(-1px, -1px)", "boxShadow": "5px 5px 0 #172024"}
        active = {"transform": "translate(4px, 4px)", "boxShadow": "0 0 0 #172024"}
    return css_sample(".action", styles, v.text("label")[:80] or "Continue", "button", hover, active)


def blob(v):
    rnd = random.Random(v.number("seed", 0, 2**32 - 1, integer=True))
    jitter = v.number("irregularity", 0, 49)
    # Opposite values on each edge sum to 100%, ensuring a continuous organic outline.
    a, b, c, d = [round(50 + rnd.uniform(-jitter, jitter)) for _ in range(4)]
    value = f"{a}% {100 - a}% {b}% {100 - b}% / {c}% {d}% {100 - d}% {100 - c}%"
    return css_sample(
        ".blob",
        {"borderRadius": value, "backgroundColor": as_hex(v, "surface"), "aspectRatio": "1 / 1"},
        "Blob",
        "blob",
    )


SURFACE = color("surface", "Surface color", "#91c4b4")
INK = color("ink", "Ink color", "#172624")
RADIUS = num("radius", "Corner radius (px)", 16)
TOOLS = [
    Tool(
        "gradient-generator",
        "Gradient Generator",
        gradient,
        [
            choice("kind", "Gradient type", ["Linear", "Radial", "Conic"]),
            num("angle", "Angle (degrees)", 125),
            area("Color stops (one per line)", "#264552 0%\n#81b3a4 55%\n#ecd9b6 100%", "stops"),
        ],
        "Generate CSS",
        live=True,
    ),
    Tool(
        "css-shadow",
        "Shadow Generator",
        shadow,
        [
            area(
                "Layers: x y blur spread color opacity",
                "0 4 12 -2 #182823 25\n0 15 32 -6 #182823 15",
                "layers",
            ),
            SURFACE,
        ],
        "Generate shadow",
        live=True,
    ),
    Tool(
        "border-radius",
        "Border Radius",
        radius,
        [
            num("tl", "Top left", 28),
            num("tr", "Top right", 8),
            num("br", "Bottom right", 28),
            num("bl", "Bottom left", 8),
            choice("unit", "Unit", ["px", "%"]),
            SURFACE,
        ],
        "Generate CSS",
        live=True,
    ),
    Tool(
        "text-shadow-generator",
        "Text Shadow Generator",
        text_shadow,
        [
            f("label", "Sample text", default="Headline"),
            choice("mode", "Style", ["Layered", "3D extrusion", "Hard"]),
            num("x", "Horizontal offset per layer", 1),
            num("y", "Vertical offset per layer", 2),
            num("blur", "Blur per layer", 1),
            num("layers", "Layer count", 4),
            num("opacity", "Shadow opacity (%)", 45),
            color("ink", "Shadow color", "#225251"),
            color("textcolor", "Text color", "#255f52"),
        ],
        "Generate CSS",
        live=True,
    ),
    Tool(
        "glassmorphism-generator",
        "Glassmorphism Generator",
        glass,
        [
            color("tint", "Glass tint", "#ffffff"),
            num("opacity", "Glass opacity (%)", 30),
            num("blur", "Blur (px)", 12),
            RADIUS,
        ],
        "Generate CSS",
        live=True,
    ),
    Tool(
        "neumorphism-generator",
        "Neumorphism Generator",
        neumorphism,
        [
            SURFACE,
            choice("mode", "Surface", ["Flat", "Concave", "Convex", "Pressed"]),
            choice("direction", "Light source", ["Top left", "Top right", "Bottom left", "Bottom right"]),
            num("distance", "Shadow distance (px)", 7),
            num("blur", "Shadow blur (px)", 16),
            num("contrast", "Relief contrast (%)", 34),
            RADIUS,
        ],
        "Generate CSS",
        live=True,
    ),
    Tool(
        "neo-brutalism-generator",
        "Neo-Brutalism Generator",
        neo,
        [SURFACE, INK, num("width", "Border width (px)", 3), num("offset", "Shadow offset (px)", 6), RADIUS],
        "Generate CSS",
        live=True,
    ),
    Tool(
        "css-button-generator",
        "CSS Button Generator",
        button,
        [
            f("label", "Button label", default="Continue"),
            choice("mode", "Variant", ["Solid", "Outline", "Soft", "Neo-brutal"]),
            color("surface", "Button color", "#21665b"),
            color("ink", "Text color", "#ffffff"),
            num("vertical", "Vertical padding (px)", 10),
            num("horizontal", "Horizontal padding (px)", 22),
            RADIUS,
        ],
        "Generate button CSS",
        live=True,
    ),
    Tool(
        "css-blob-generator",
        "CSS Blob Generator",
        blob,
        [SURFACE, num("seed", "Shape seed", 8), num("irregularity", "Irregularity (%)", 29)],
        "Generate shape",
        live=True,
    ),
]
