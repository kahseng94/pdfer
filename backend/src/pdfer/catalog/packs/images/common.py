"""Raster input/output and controls used by the image tools."""

import re
from pathlib import Path

from pdfer.developer.model import Download, field_spec, upload
from pdfer.developer.packs.graphics import FONT, archive, colored, encoded, image, pixels

SOURCE = upload("Source image", accept="image/*")
SOURCES = upload("Source images, in output order", multiple=True, accept="image/*")


def number(key, label, default):
    return field_spec(key, label, "number", default)


def color(key, label, default):
    return field_spec(key, label, "color", default)


def stem(file):
    value = re.sub(r"[^.\w-]+", "-", Path(file.name.replace("\\", "/")).stem).strip(".-")
    return value[:96] or "image"


def result(v, out, suffix):
    # Rebuilt shareable images should not carry hidden source thumbnails, EXIF or text chunks.
    out.info.clear()
    return Download(f"{stem(v.file())}-{suffix}.png", encoded(out), "image/png")


__all__ = [
    "FONT",
    "SOURCE",
    "SOURCES",
    "archive",
    "color",
    "colored",
    "encoded",
    "image",
    "number",
    "pixels",
    "result",
    "stem",
]
