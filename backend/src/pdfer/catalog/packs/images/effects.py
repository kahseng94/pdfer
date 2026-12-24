"""Photo effects. Pixel transforms retain the source alpha channel and native dimensions."""

import math

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

from pdfer.catalog.vision import MODES, simulate
from pdfer.developer.model import Tool, choice

from .common import SOURCE, color, colored, image, number, result


def rgb_result(source, rgb):
    output = rgb.convert("RGBA")
    output.putalpha(source.getchannel("A"))
    return output


def sepia(v, source):
    rgb = source.convert("RGB")
    warm = rgb.convert("RGB", (0.393, 0.769, 0.189, 0, 0.349, 0.686, 0.168, 0, 0.272, 0.534, 0.131, 0))
    return Image.blend(rgb, warm, v.number("amount", 0, 100) / 100)


def duotone(v, source):
    return ImageOps.colorize(
        source.convert("L"), colored(v.text("shadows"))[:3], colored(v.text("lights"))[:3]
    )


def posterize(v, source):
    steps = v.number("levels", 2, 64, integer=True) - 1
    lut = [round(round(i * steps / 255) * 255 / steps) for i in range(256)]
    return source.convert("RGB").point(lut * 3)


def sobel(v, source):
    strength = v.number("strength", 0.1, 5)
    gray = source.convert("L")
    output = Image.new("L", source.size)
    for y in range(0, source.height, 128):
        end = min(y + 128, source.height)
        slab = np.asarray(
            gray.crop((0, max(y - 1, 0), source.width, min(end + 1, source.height))), dtype=np.int16
        )
        grid = np.pad(slab, ((int(y == 0), int(end == source.height)), (1, 1)), mode="edge")
        dx = (
            grid[:-2, 2:]
            + 2 * grid[1:-1, 2:]
            + grid[2:, 2:]
            - grid[:-2, :-2]
            - 2 * grid[1:-1, :-2]
            - grid[2:, :-2]
        )
        dy = (
            grid[2:, :-2]
            + 2 * grid[2:, 1:-1]
            + grid[2:, 2:]
            - grid[:-2, :-2]
            - 2 * grid[:-2, 1:-1]
            - grid[:-2, 2:]
        )
        edges = np.clip(np.hypot(dx.astype(np.float32), dy.astype(np.float32)) * strength, 0, 255)
        output.paste(Image.fromarray(edges.astype(np.uint8)), (0, y))
    return output


def sketch(v, source):
    gray = source.convert("L")
    halo = ImageOps.invert(gray).filter(ImageFilter.GaussianBlur(v.number("radius", 0.1, 100)))
    result = Image.new("L", source.size)
    for y in range(0, source.height, 128):
        bounds = (0, y, source.width, min(y + 128, source.height))
        light = np.asarray(gray.crop(bounds), dtype=np.float32)
        divisor = 255 - np.asarray(halo.crop(bounds), dtype=np.float32)
        values = np.divide(255 * light, divisor, out=np.full_like(light, 255), where=divisor > 0)
        result.paste(Image.fromarray(np.clip(values, 0, 255).astype(np.uint8)), (0, y))
    return result


def halftone(v, source):
    cell = v.number("cell", 3, 160, integer=True)
    width, height = source.size
    cols, rows = math.ceil(width / cell), math.ceil(height / cell)
    tones = source.convert("L").resize((cols, rows), Image.Resampling.BOX)
    paper = Image.new("RGB", (width, height), colored(v.text("paper"))[:3])
    draw = ImageDraw.Draw(paper)
    ink = colored(v.text("ink"))[:3]
    for index, lum in enumerate(tones.get_flattened_data()):
        if lum == 255:
            continue
        x = (index % cols + 0.5) * cell
        y = (index // cols + 0.5) * cell
        radius = cell * 0.57 * math.sqrt(1 - lum / 255)
        draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=ink)
    return paper


def pixel_blocks(source, block):
    size = (max(1, math.ceil(source.width / block)), max(1, math.ceil(source.height / block)))
    return source.resize(size, Image.Resampling.BOX).resize(source.size, Image.Resampling.NEAREST)


def vignette(v, source):
    strength = v.number("amount", 0, 100) / 100
    x = (np.arange(source.width, dtype=np.float32) + 0.5 - source.width / 2) / max(source.width / 2, 0.5)
    output = Image.new("RGB", source.size)
    for top in range(0, source.height, 128):
        bottom = min(top + 128, source.height)
        y = (np.arange(top, bottom, dtype=np.float32) + 0.5 - source.height / 2) / max(source.height / 2, 0.5)
        distance = (x[None, :] ** 2 + y[:, None] ** 2) / 2
        r = np.asarray(source.crop((0, top, source.width, bottom)).convert("RGB"), dtype=np.float32)
        adjusted = np.rint(r * (1 - strength * distance[:, :, None])).clip(0, 255).astype(np.uint8)
        output.paste(Image.fromarray(adjusted), (0, top))
    return output


def grain(v, source):
    strength = v.number("amount", 0, 100)
    rng = np.random.default_rng(v.number("seed", 0, 2**32 - 1, integer=True))
    output = Image.new("RGB", source.size)
    for y in range(0, source.height, 128):
        bounds = (0, y, source.width, min(y + 128, source.height))
        rgb = np.asarray(source.crop(bounds).convert("RGB"), dtype=np.float32)
        noise = rng.normal(0, strength, (rgb.shape[0], rgb.shape[1], 1))
        output.paste(Image.fromarray(np.rint(rgb + noise).clip(0, 255).astype(np.uint8)), (0, y))
    return output


def gamma(v, source):
    exponent = 1 / v.number("gamma", 0.1, 5)
    return source.convert("RGB").point([round(255 * (i / 255) ** exponent) for i in range(256)] * 3)


def hue(v, source):
    shift = round(v.number("degrees", -360, 360) * 256 / 360)
    if not shift % 256:
        return source.convert("RGB")
    h, s, b = source.convert("RGB").convert("HSV").split()
    return Image.merge("HSV", (h.point([(i + shift) % 256 for i in range(256)]), s, b)).convert("RGB")


def chroma(v):
    original = image(v.file())
    output = Image.new("RGBA", original.size)
    key = 1 if v.text("key") == "Green" else 2
    others = [c for c in range(3) if c != key]
    threshold = v.number("threshold", 0, 254)
    softness = v.number("softness", 1, 255)
    despill = v.number("spill", 0, 100) / 100
    for top in range(0, original.height, 128):
        bounds = (0, top, original.width, min(top + 128, original.height))
        pixels = np.asarray(original.crop(bounds), dtype=np.float32)
        other = np.maximum(pixels[:, :, others[0]], pixels[:, :, others[1]])
        dominance = pixels[:, :, key] - other
        mask = np.clip((dominance - threshold) / softness, 0, 1)
        pixels[:, :, key] -= np.maximum(dominance, 0) * despill * mask
        pixels[:, :, 3] *= 1 - mask
        output.paste(Image.fromarray(np.rint(pixels).clip(0, 255).astype(np.uint8)), (0, top))
    return result(v, output, "keyed")


OPERATIONS = {}


def effect(slug, name, apply, fields=()):
    OPERATIONS[slug] = apply

    def run(v):
        original = image(v.file())
        return result(v, rgb_result(original, apply(v, original)), slug)

    return Tool(slug, name, run, [SOURCE, *fields], "Apply effect")


def threshold(v, source):
    cutoff = v.number("threshold", 0, 255, integer=True)
    return source.convert("L").point([255 if n >= cutoff else 0 for n in range(256)])


TOOLS = [
    effect("sepia-filter", "Sepia Filter", sepia, [number("amount", "Strength (%)", 100)]),
    effect("invert-image", "Invert Colors", lambda v, s: ImageOps.invert(s.convert("RGB"))),
    effect(
        "duotone-generator",
        "Duotone Effect",
        duotone,
        [color("shadows", "Shadows", "#172035"), color("lights", "Highlights", "#f5be84")],
    ),
    effect("posterize-image", "Posterize Image", posterize, [number("levels", "Levels per channel", 5)]),
    effect("threshold-image", "Black & White Threshold", threshold, [number("threshold", "Cutoff", 128)]),
    effect("emboss-image", "Emboss Effect", lambda v, s: s.convert("RGB").filter(ImageFilter.EMBOSS)),
    effect("edge-detection", "Edge Detection", sobel, [number("strength", "Edge strength", 1)]),
    effect("photo-to-sketch", "Photo to Pencil Sketch", sketch, [number("radius", "Pencil radius (px)", 9)]),
    effect(
        "halftone-generator",
        "Halftone Generator",
        halftone,
        [
            number("cell", "Dot spacing (px)", 9),
            color("ink", "Ink", "#242424"),
            color("paper", "Paper", "#ffffff"),
        ],
    ),
    effect(
        "pixel-art-maker",
        "Pixelate Image",
        lambda v, s: pixel_blocks(s, v.number("block", 1, 1024, integer=True)),
        [number("block", "Block size (px)", 12)],
    ),
    effect(
        "colorize-image",
        "Colorize Image",
        lambda v, s: ImageOps.colorize(s.convert("L"), (0, 0, 0), colored(v.text("tint"))[:3]),
        [color("tint", "Tint", "#efad80")],
    ),
    effect("vignette-effect", "Vignette", vignette, [number("amount", "Edge darkening (%)", 70)]),
    effect(
        "film-grain",
        "Film Grain",
        grain,
        [number("amount", "Grain strength", 18), number("seed", "Grain seed", 3)],
    ),
    effect(
        "blur-image",
        "Blur Image",
        lambda v, s: s.filter(ImageFilter.GaussianBlur(v.number("radius", 0, 150))),
        [number("radius", "Blur radius (px)", 8)],
    ),
    effect("gamma-correction", "Gamma Correction", gamma, [number("gamma", "Gamma", 1.4)]),
    effect("hue-shift", "Hue Shift", hue, [number("degrees", "Hue rotation (degrees)", 60)]),
    effect(
        "solarize-image",
        "Solarize",
        lambda v, s: ImageOps.solarize(s.convert("RGB"), v.number("cutoff", 0, 255, integer=True)),
        [number("cutoff", "Solarize above", 128)],
    ),
    effect(
        "image-color-blindness",
        "Color Blindness Check (Image)",
        lambda v, s: simulate(s, v.text("vision")),
        [choice("vision", "Simulation", MODES)],
    ),
    Tool(
        "green-screen-remover",
        "Green Screen Remover",
        chroma,
        [
            SOURCE,
            choice("key", "Screen color", ["Green", "Blue"]),
            number("threshold", "Minimum channel dominance", 24),
            number("softness", "Transition width", 45),
            number("spill", "Spill suppression (%)", 80),
        ],
        "Remove background",
    ),
]
