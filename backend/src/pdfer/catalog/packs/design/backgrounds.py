"""Generate deterministic mesh, gradient, geometric and noise artwork at the chosen size."""

import math
from urllib.parse import quote

import numpy as np
from PIL import Image, ImageDraw

from pdfer.developer.model import Download, Tool, area, choice, field_spec as f
from pdfer.developer.packs.graphics import colored, encoded, pixels

PATTERNS = ["Dots", "Grid", "Stripes", "Diagonal stripes", "Waves", "Checks", "Diamonds"]
SIZE = [f("width", "Width (px)", "number", 960), f("height", "Height (px)", "number", 540)]
COLORS = area("Colors (one HEX color per line)", "#163852\n#458b90\n#e8ce9e\n#e3866e", "colors")
SEED = f("seed", "Seed", "number", 17)
TILE_FIELDS = [
    choice("pattern", "Pattern", PATTERNS),
    f("spacing", "Tile size (px)", "number", 40),
    f("stroke", "Mark width (px)", "number", 4),
    f("ink", "Pattern color", "color", "#36766e"),
    f("paper", "Background color", "color", "#f0eee3"),
]


def palette_input(text):
    values = [x.strip() for line in text.splitlines() for x in line.split(",") if x.strip()]
    if not 2 <= len(values) <= 12:
        raise ValueError("Choose between two and twelve colors.")
    return [colored(s)[:3] for s in values]


def hex_color(rgb):
    return "#{:02x}{:02x}{:02x}".format(*tuple(rgb[:3]))


def png(im, name):
    return Download(name + ".png", encoded(im), "image/png")


def size(v):
    dims = (v.number("width", 1, 8192, integer=True), v.number("height", 1, 8192, integer=True))
    pixels(*dims)
    return dims


def tile_parameters(v):
    spacing = v.number("spacing", 4, 512, integer=True)
    width = v.number("stroke", 1, 512, integer=True)
    if width > spacing / 2:
        raise ValueError("The mark width must fit inside half the tile size.")
    return v.text("pattern"), spacing, width, colored(v.text("ink"))[:3], colored(v.text("paper"))[:3]


def pattern_tile(v):
    kind, spacing, width, ink, paper = tile_parameters(v)
    # Supersample curved and diagonal edges once, then repeat the seamless tile.
    scale = 3
    n = spacing * scale
    stroke = width * scale
    tile = Image.new("RGB", (n, n), paper)
    d = ImageDraw.Draw(tile)
    if kind == "Dots":
        d.ellipse(((n - stroke) / 2, (n - stroke) / 2, (n + stroke) / 2, (n + stroke) / 2), fill=ink)
    elif kind == "Grid":
        d.rectangle((0, 0, stroke - 1, n), fill=ink)
        d.rectangle((0, 0, n, stroke - 1), fill=ink)
    elif kind == "Stripes":
        d.rectangle((0, 0, n, stroke - 1), fill=ink)
    elif kind == "Diagonal stripes":
        for x in (-n, 0, n):
            d.line((x, n, x + n, 0), fill=ink, width=stroke)
    elif kind == "Checks":
        d.rectangle((0, 0, n // 2 - 1, n // 2 - 1), fill=ink)
        d.rectangle((n // 2, n // 2, n, n), fill=ink)
    elif kind == "Diamonds":
        d.polygon([(n // 2, 0), (n - 1, n // 2), (n // 2, n - 1), (0, n // 2)], fill=ink)
    else:
        points = [(x, n / 2 + math.sin(2 * math.pi * x / n) * n * 0.22) for x in range(-stroke, n + stroke)]
        d.line(points, fill=ink, width=stroke)
    return tile.resize((spacing, spacing), Image.Resampling.LANCZOS)


def repeat(tile, dims):
    out = Image.new("RGB", dims)
    out.paste(tile, (0, 0))
    width, height = min(tile.width, out.width), min(tile.height, out.height)
    while width < out.width:
        amount = min(width, out.width - width)
        out.paste(out.crop((0, 0, amount, height)), (width, 0))
        width += amount
    while height < out.height:
        amount = min(height, out.height - height)
        out.paste(out.crop((0, 0, out.width, amount)), (0, height))
        height += amount
    return out


def mesh(v, dims):
    colors = np.asarray(palette_input(v.text("colors")), dtype=np.float32)
    rng = np.random.default_rng(v.number("seed", 0, 2**32 - 1, integer=True))
    softness = v.number("blend", 1, 100) / 100
    w, h = dims
    scale = min(1, 360 / max(dims))
    small = (max(1, round(w * scale)), max(1, round(h * scale)))
    y, x = np.mgrid[0 : small[1], 0 : small[0]].astype(np.float32)
    x /= max(1, small[0] - 1)
    y /= max(1, small[1] - 1)
    # Spread the centers across grid cells before jittering to keep every chosen color visible.
    cols = math.ceil(math.sqrt(len(colors)))
    rows = math.ceil(len(colors) / cols)
    cells = rng.permutation(cols * rows)[: len(colors)]
    numerator = np.zeros((*x.shape, 3), dtype=np.float32)
    denominator = np.zeros_like(x)
    for cell, c in zip(cells, colors):
        cx = (cell % cols + rng.uniform(0.1, 0.9)) / cols
        cy = (cell // cols + rng.uniform(0.1, 0.9)) / rows
        dist = (x - cx) ** 2 + (y - cy) ** 2
        weight = np.exp(-dist / (0.018 + 0.10 * softness))
        numerator += weight[:, :, None] * c
        denominator += weight
    output = Image.fromarray(np.rint(numerator / denominator[:, :, None]).clip(0, 255).astype(np.uint8))
    return output.resize(dims, Image.Resampling.BICUBIC)


def noise(v, dims):
    rng = np.random.default_rng(v.number("seed", 0, 2**32 - 1, integer=True))
    strength = v.number("grain", 0, 100)
    base = np.asarray(colored(v.text("base"))[:3], dtype=np.float32)
    out = Image.new("RGB", dims)
    for top in range(0, dims[1], 128):
        h = min(dims[1] - top, 128)
        grain = rng.normal(0, strength, (h, dims[0], 3 if v.text("channels") == "Color" else 1))
        out.paste(Image.fromarray(np.rint(base + grain).clip(0, 255).astype(np.uint8)), (0, top))
    return out


def gradient(v, dims, radial):
    colors = np.asarray(palette_input(v.text("colors")), dtype=np.float32)
    stops = np.linspace(0, 1, len(colors))
    w, h = dims
    x = (np.arange(w, dtype=np.float32) + 0.5) / w
    out = Image.new("RGB", dims)
    angle = math.radians(v.number("angle", -360, 360))
    dx, dy = math.sin(angle), -math.cos(angle)
    extent = abs(dx) * w + abs(dy) * h
    for top in range(0, h, 128):
        y = ((np.arange(top, min(h, top + 128), dtype=np.float32) + 0.5) / h)[:, None]
        t = (
            np.sqrt(((x - 0.5) * 2) ** 2 + ((y - 0.5) * 2) ** 2) / math.sqrt(2)
            if radial
            else 0.5 + ((x - 0.5) * w * dx + (y - 0.5) * h * dy) / extent
        )
        rgb = np.stack([np.interp(t, stops, colors[:, k]) for k in range(3)], axis=2)
        out.paste(Image.fromarray(np.rint(rgb).astype(np.uint8)), (0, top))
    return out


def wallpaper(v):
    dims = size(v)
    kind = v.text("kind")
    if kind == "Mesh":
        out = mesh(v, dims)
    elif kind == "Pattern":
        out = repeat(pattern_tile(v), dims)
    elif kind == "Noise":
        out = noise(v, dims)
    else:
        out = gradient(v, dims, kind == "Radial gradient")
    return png(out, "background")


def pattern_css(v):
    kind, n, s, ink, paper = tile_parameters(v)
    fg = hex_color(ink)
    bg = hex_color(paper)
    px = lambda number: f"{number:g}px"
    if kind == "Dots":
        layers = f"radial-gradient(circle, {fg} {px(s / 2)}, transparent {px(s / 2 + 0.5)})"
    elif kind == "Grid":
        layers = f"linear-gradient(to right, {fg} {s}px, transparent {s}px), linear-gradient(to bottom, {fg} {s}px, transparent {s}px)"
    elif kind == "Stripes":
        layers = f"linear-gradient(to bottom, {fg} {s}px, transparent {s}px)"
    elif kind == "Diagonal stripes":
        layers = f"repeating-linear-gradient(45deg, {fg} 0 {s}px, transparent {s}px {px(n / math.sqrt(2))})"
    elif kind == "Checks":
        layers = f"conic-gradient({fg} 25%, transparent 0 50%, {fg} 0 75%, transparent 0)"
    elif kind == "Diamonds":
        layers = f"linear-gradient(45deg, {bg} 25%, transparent 25% 75%, {bg} 75%), linear-gradient(-45deg, {bg} 25%, {fg} 25% 75%, {bg} 75%)"
    else:
        # Two offset CSS radial bands create a connected scalloped wave tile.
        layers = f"radial-gradient(ellipse at 50% 0%, transparent {px(n * 0.4)}, {fg} {px(n * 0.4)} {px(n * 0.4 + s)}, transparent {px(n * 0.4 + s + 0.5)})"
    styles = {"backgroundColor": bg, "backgroundImage": layers, "backgroundSize": f"{n}px {n}px"}
    return css_sample(".pattern", styles, "Pattern", "surface")


def css_sample(selector, styles, label, kind="card", hover=None, active=None):
    def rules(key, props):
        def dashed(s):
            return "".join("-" + c.lower() if c.isupper() else c for c in s)

        return (
            key + " {\n" + "\n".join(f"  {dashed(prop)}: {value};" for prop, value in props.items()) + "\n}"
        )

    text = rules(selector, styles)
    if hover:
        text += "\n\n" + rules(selector + ":hover", hover)
    if active:
        text += "\n\n" + rules(selector + ":active", active)
    return {
        "text": text,
        "cssPreview": {
            "kind": kind,
            "label": label,
            "styles": styles,
            "hover": hover or {},
            "active": active or {},
        },
    }


def css_noise(v):
    seed = v.number("seed", 0, 65535, integer=True)
    frequency = v.number("frequency", 0.02, 2)
    octaves = v.number("octaves", 1, 6, integer=True)
    opacity = v.number("opacity", 0, 100) / 100
    bg = hex_color(colored(v.text("base")))
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160">'
        f'<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency="{frequency:g}" numOctaves="{octaves}" seed="{seed}" stitchTiles="stitch"/></filter>'
        f'<rect width="100%" height="100%" opacity="{opacity:g}" filter="url(#grain)"/></svg>'
    )
    uri = 'url("data:image/svg+xml,' + quote(svg, safe="") + '")'
    return css_sample(".grain", {"backgroundColor": bg, "backgroundImage": uri}, "Noise texture", "surface")


NOISE = [
    f("base", "Base color", "color", "#a29a90"),
    f("grain", "Noise strength", "number", 24),
    choice("channels", "Grain", ["Monochrome", "Color"]),
]
MESH = [COLORS, SEED, f("blend", "Blending (%)", "number", 55)]
TOOLS = [
    Tool(
        "background-generator",
        "Background Generator",
        wallpaper,
        [
            *SIZE,
            choice(
                "kind", "Background type", ["Mesh", "Linear gradient", "Radial gradient", "Pattern", "Noise"]
            ),
            *MESH,
            f("angle", "Gradient angle (degrees)", "number", 135),
            *TILE_FIELDS,
            *NOISE,
        ],
        "Generate wallpaper",
    ),
    Tool(
        "mesh-gradient-generator",
        "Mesh Gradient Generator",
        lambda v: png(mesh(v, size(v)), "mesh-gradient"),
        [*SIZE, *MESH],
        "Generate mesh",
    ),
    Tool(
        "pattern-generator",
        "Pattern Generator",
        lambda v: png(repeat(pattern_tile(v), size(v)), "pattern"),
        [*SIZE, *TILE_FIELDS],
        "Generate pattern",
    ),
    Tool(
        "noise-texture-generator",
        "Noise Texture Generator",
        lambda v: png(noise(v, size(v)), "noise"),
        [*SIZE, *NOISE, SEED],
        "Generate texture",
    ),
    Tool(
        "css-pattern-generator", "CSS Pattern Generator", pattern_css, TILE_FIELDS, "Generate CSS", live=True
    ),
    Tool(
        "css-noise-generator",
        "CSS Noise Generator",
        css_noise,
        [
            f("base", "Base color", "color", "#dedacc"),
            f("frequency", "Noise frequency", "number", 0.7),
            f("octaves", "Octaves", "number", 3),
            f("opacity", "Texture opacity (%)", "number", 28),
            SEED,
        ],
        "Generate CSS",
        live=True,
    ),
]
