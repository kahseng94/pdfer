"""Audition effects against the original and isolate ink or flat backgrounds."""

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps

from pdfer.developer.model import Tool, choice

from . import effects
from .common import SOURCE, color, colored, image, number, result

STANDALONE = {t.slug: t for t in effects.TOOLS}
EFFECTS = {
    "Duotone": "duotone-generator",
    "Halftone": "halftone-generator",
    "Sketch": "photo-to-sketch",
    "Emboss": "emboss-image",
    "Edges": "edge-detection",
    "Posterize": "posterize-image",
    "Sepia": "sepia-filter",
    "Invert": "invert-image",
    "Threshold": "threshold-image",
    "Pixelate": "pixel-art-maker",
    "Colorize": "colorize-image",
    "Vignette": "vignette-effect",
    "Film grain": "film-grain",
    "Blur": "blur-image",
    "Gamma": "gamma-correction",
    "Hue shift": "hue-shift",
    "Solarize": "solarize-image",
}
OTHER = ["Grayscale", "Sharpen", "Warm", "Cool"]
LOOKS = ["Cinematic", "Fade", "Matte", "Noir", "Warm", "Cool", "Vintage", "Chrome", "Vivid", "Original"]


def curves(im, scales, lifts):
    return im.convert("RGB").point(
        [
            round(max(0, min(255, i * scale + lift)))
            for scale, lift in zip(scales, lifts, strict=True)
            for i in range(256)
        ]
    )


def film(im, name):
    if name in ("Grayscale", "Noir"):
        grey = ImageOps.grayscale(im).convert("RGB")
        return ImageEnhance.Contrast(grey).enhance(1.42) if name == "Noir" else grey
    if name == "Sharpen":
        return im.filter(ImageFilter.UnsharpMask(radius=2, percent=190, threshold=2))
    if name == "Warm":
        return curves(im, (1.07, 1, 0.88), (8, 2, -2))
    if name == "Cool":
        return curves(im, (0.92, 1, 1.1), (-3, 1, 9))
    tone = im.convert("RGB")
    if name == "Cinematic":
        return curves(ImageEnhance.Color(tone).enhance(0.72), (1.11, 1.06, 1.02), (-6, 1, 10))
    if name == "Fade":
        return curves(ImageEnhance.Color(tone).enhance(0.7), (0.8, 0.81, 0.83), (32, 31, 34))
    if name == "Matte":
        return curves(ImageEnhance.Color(tone).enhance(0.86), (0.78, 0.75, 0.72), (30, 30, 35))
    if name == "Vintage":
        return curves(ImageEnhance.Color(tone).enhance(0.76), (1.03, 0.91, 0.76), (11, 9, 18))
    if name == "Chrome":
        return ImageEnhance.Contrast(ImageEnhance.Color(tone).enhance(1.22)).enhance(1.22)
    if name == "Vivid":
        return ImageEnhance.Color(tone).enhance(1.66)
    return tone


def audition(v):
    im = image(v.file())
    name = v.text("effect")
    if name in EFFECTS:
        slug = EFFECTS[name]
        settings = STANDALONE[slug].inputs({})
        applied = effects.OPERATIONS[slug](settings, im)
    else:
        applied = film(im, name)
    blend = Image.blend(im.convert("RGB"), applied.convert("RGB"), v.number("strength", 0, 100) / 100)
    return result(v, effects.rgb_result(im, blend), "filtered")


def remove(v):
    im = image(v.file())
    bg = np.array(colored(v.text("key"))[:3], dtype=np.float32)
    tolerance = v.number("tolerance", 0, 255)
    feather = v.number("softness", 0, 255)
    refine = v.number("defringe", 0, 100) / 100
    opacity = Image.new("L", im.size)
    for top in range(0, im.height, 128):
        box = (0, top, im.width, min(im.height, top + 128))
        rgb = np.asarray(im.crop(box), dtype=np.float32)[:, :, :3]
        delta = np.max(np.abs(rgb - bg), axis=2)
        keep = np.clip((delta - tolerance) / feather, 0, 1) if feather else (delta > tolerance)
        opacity.paste(Image.fromarray(np.rint(keep * 255).astype(np.uint8)), (0, top))
    if v.text("mode") == "Edge-connected":
        # A single outside border joins all four edges. Enclosed holes remain untouched.
        mask = Image.new("L", (im.width + 2, im.height + 2), 255)
        mask.paste(opacity.point([255] * 255 + [0]), (1, 1))
        ImageDraw.floodfill(mask, (0, 0), 127)
        preserve = mask.crop((1, 1, im.width + 1, im.height + 1)).point(
            [0 if i == 127 else 255 for i in range(256)]
        )
        opacity.paste(255, mask=preserve)
    output = Image.new("RGBA", im.size)
    ink = colored(v.text("ink"))[:3] if v.text("recolor") == "Solid ink color" else None
    for top in range(0, im.height, 128):
        box = (0, top, im.width, min(im.height, top + 128))
        pixels = np.array(im.crop(box), dtype=np.float32)
        keep = np.asarray(opacity.crop(box), dtype=np.float32)[:, :, None] / 255
        if ink:
            pixels[:, :, :3] = ink
        elif refine:
            unblended = (pixels[:, :, :3] - bg * (1 - keep)) / np.maximum(keep, 1 / 255)
            pixels[:, :, :3] += (np.clip(unblended, 0, 255) - pixels[:, :, :3]) * refine
        pixels[:, :, 3:] *= keep
        output.paste(Image.fromarray(np.rint(pixels).astype(np.uint8)), (0, top))
    if v.text("trim") == "Crop to foreground":
        bounds = output.getchannel("A").getbbox()
        if bounds:
            output = output.crop(bounds)
    return result(v, output, "transparent")


def removal(slug, name, edge=False, signature=False):
    fields = [
        SOURCE,
        color("key", "Background color", "#ffffff"),
        choice(
            "mode",
            "Remove matching pixels",
            ["Everywhere", "Edge-connected"],
            "Edge-connected" if edge else "Everywhere",
        ),
        number("tolerance", "Color tolerance", 32 if signature else 16),
        number("softness", "Edge softness", 128 if signature else 24),
        number("defringe", "Remove edge color spill (%)", 75),
        choice("trim", "Output bounds", ["Keep image size", "Crop to foreground"]),
    ]
    if signature:
        fields.extend(
            (
                choice("recolor", "Ink", ["Preserve original", "Solid ink color"]),
                color("ink", "Ink color", "#171717"),
            )
        )
    return Tool(slug, name, remove, fields, "Export transparent PNG")


TOOLS = [
    Tool(
        "image-filters",
        "Image Filters",
        audition,
        [SOURCE, choice("effect", "Film look", LOOKS), number("strength", "Strength (%)", 100)],
        "Apply look",
    ),
    Tool(
        "image-effects",
        "Image Effects",
        audition,
        [SOURCE, choice("effect", "Effect", [*EFFECTS, *OTHER]), number("strength", "Strength (%)", 100)],
        "Apply effect",
    ),
    removal("remove-background", "Remove Solid Background", edge=True),
    removal("remove-white-background", "Remove White Background"),
    removal("signature-extractor", "Signature Extractor", signature=True),
]
