"""Image selections, palette extraction, text overlays, frame sequences and tile exports."""

import html
import io
import json
import math
from collections import Counter

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps

from pdfer.developer.model import Download, Tool, area, choice, data_uri, field_spec as f, table

from .common import (
    FONT,
    SOURCE,
    SOURCES,
    archive,
    color,
    colored,
    encoded,
    image,
    number,
    pixels,
    result,
    stem,
)
from .effects import pixel_blocks

POSITIONS = [
    "Bottom right",
    "Bottom center",
    "Bottom left",
    "Center right",
    "Center",
    "Center left",
    "Top right",
    "Top center",
    "Top left",
]
FAMILIES = {"Sans": "DejaVuSans.ttf", "Serif": "DejaVuSerif.ttf", "Mono": "DejaVuSansMono.ttf"}


def get_font(v):
    return ImageFont.truetype(str(FONT / FAMILIES[v.text("font")]), v.number("size", 1, 600, integer=True))


def wrapped(draw, text, font, width, stroke=0):
    if len(text) > 2000:
        raise ValueError("Use at most 2,000 characters of overlay text.")
    lines = []
    for paragraph in text.splitlines() or [""]:
        current = ""
        for word in paragraph.split():
            candidate = (current + " " + word).strip()
            if current and draw.textlength(candidate, font=font) + stroke * 2 > width:
                lines.append(current)
                current = ""
            if draw.textlength(word, font=font) > width:
                for character in word:
                    if current and draw.textlength(current + character, font=font) > width:
                        lines.append(current)
                        current = ""
                    current += character
            else:
                current = (current + " " + word).strip()
        lines.append(current)
    if len(lines) > 300:
        raise ValueError("The text needs too many lines at this size.")
    return "\n".join(lines)


def text_layer(
    source, text, font, ink, position, stroke=0, outline=(0, 0, 0, 255), opacity=100, margin=0, anchor=None
):
    if not text.strip():
        raise ValueError("Enter text to place on the image.")
    overlay = Image.new("RGBA", source.size)
    draw = ImageDraw.Draw(overlay)
    # Keep a preset usable on small images. The selected size remains the upper bound.
    room_width = max(1, source.width - 2 * margin)
    room_height = max(1, source.height - 2 * margin)
    while True:
        label = wrapped(draw, text, font, room_width, stroke)
        bounds = draw.multiline_textbbox(
            (0, 0), label, font=font, stroke_width=stroke, spacing=2, align="center"
        )
        width, height = bounds[2] - bounds[0], bounds[3] - bounds[1]
        ratio = min(room_width / max(width, 1), room_height / max(height, 1))
        if ratio >= 1 or font.size <= 1:
            break
        font = font.font_variant(size=max(1, min(font.size - 1, int(font.size * ratio))))
    if anchor is not None:
        x, y = anchor
    else:
        lower = position.lower()
        x = (
            margin
            if "left" in lower
            else source.width - margin - width
            if "right" in lower
            else (source.width - width) / 2
        )
        y = (
            margin
            if "top" in lower
            else source.height - margin - height
            if "bottom" in lower
            else (source.height - height) / 2
        )

    def faded(c):
        return (*c[:3], round(c[3] * opacity / 100))

    draw.multiline_text(
        (x - bounds[0], y - bounds[1]),
        label,
        font=font,
        fill=faded(ink),
        stroke_width=stroke,
        stroke_fill=faded(outline),
        spacing=2,
        align="center",
    )
    return Image.alpha_composite(source, overlay)


def watermark(v):
    if not v.files:
        raise ValueError("Choose one or more images.")
    if len(v.files) > 200:
        raise ValueError("Watermark up to 200 images in one batch.")
    files = {}
    total = 0
    for file in v.files:
        source = image(file)
        total += source.width * source.height
        if total > 100_000_000:
            raise ValueError("Use at most 100 megapixels per batch.")
        stamped = text_layer(
            source,
            v.text("text"),
            get_font(v),
            colored(v.text("ink")),
            v.text("position"),
            opacity=v.number("opacity", 0, 100),
            margin=min(v.number("margin", 0, 1200, integer=True), min(source.size) // 3),
        )
        name = stem(file) + "-watermarked.png"
        i = 1
        while name in files:
            i += 1
            name = f"{stem(file)}-watermarked-{i}.png"
        files[name] = encoded(stamped)
        if len(v.files) == 1:
            return Download(name, files[name], "image/png")
    return archive("watermarked-images.zip", files)


def add_text(v):
    source = image(v.file())
    anchor = None
    if v.text("position") == "Custom":
        anchor = (source.width * v.number("x", 0, 100) / 100, source.height * v.number("y", 0, 100) / 100)
    output = text_layer(
        source,
        v.text("text"),
        get_font(v),
        colored(v.text("ink")),
        v.text("position"),
        v.number("stroke", 0, 48, integer=True),
        colored(v.text("outline")),
        margin=min(12, min(source.size) // 12),
        anchor=anchor,
    )
    return result(v, output, "text")


def caption(v):
    source = image(v.file())
    font = get_font(v)
    text = v.text("text")
    if not text.strip():
        raise ValueError("Enter a caption.")
    margin = v.number("padding", 0, 256, integer=True)
    label = wrapped(ImageDraw.Draw(source), text, font, max(1, source.width - margin * 2))
    b = ImageDraw.Draw(source).multiline_textbbox((0, 0), label, font=font, spacing=3, align="center")
    band = max(1, b[3] - b[1] + 2 * margin)
    size = (source.width, source.height + band)
    pixels(*size)
    out = Image.new("RGBA", size, colored(v.text("background")))
    top = 0 if v.text("location") == "Above" else source.height
    out.paste(source, (0, band if top == 0 else 0))
    ImageDraw.Draw(out).multiline_text(
        ((source.width - b[2] - b[0]) / 2, top + margin - b[1]),
        label,
        font=font,
        fill=colored(v.text("ink")),
        align="center",
        spacing=3,
    )
    return result(v, out, "caption")


def meme(v):
    out = image(v.file())
    font = get_font(v)
    if not v.text("top").strip() and not v.text("bottom").strip():
        raise ValueError("Enter top or bottom text.")
    for key, pos in [("top", "Top center"), ("bottom", "Bottom center")]:
        if v.text(key).strip():
            out = text_layer(
                out,
                v.text(key),
                font,
                (255, 255, 255, 255),
                pos,
                max(1, round(font.size * 0.07)),
                margin=min(12, min(out.size) // 8),
            )
    return result(v, out, "meme")


def selected_bounds(v, size):
    try:
        rows = json.loads(v.text("regions"))
    except json.JSONDecodeError:
        raise ValueError("Enter a list of image regions.") from None
    if not isinstance(rows, list) or not 1 <= len(rows) <= 200:
        raise ValueError("Choose 1–200 regions to edit.")
    width, height = size
    bounds = []
    for row in rows:
        if (
            not isinstance(row, list)
            or len(row) != 4
            or not all(type(n) in (int, float) and math.isfinite(n) for n in row)
        ):
            raise ValueError("Each region needs left, top, width and height percentages.")
        x, y, w, h = row
        if x < 0 or y < 0 or w <= 0 or h <= 0 or x + w > 100.00001 or y + h > 100.00001:
            raise ValueError("Place each region inside the image.")
        bounds.append(
            (
                math.floor(x * width / 100),
                math.floor(y * height / 100),
                min(width, math.ceil((x + w) * width / 100)),
                min(height, math.ceil((y + h) * height / 100)),
            )
        )
    return bounds


def redact(v, pixelate=False):
    source = image(v.file())
    if v.text("stage") == "Source preview":
        return result(v, source, "source")
    for rect in selected_bounds(v, source.size):
        region = source.crop(rect)
        if pixelate:
            replacement = pixel_blocks(region, v.number("strength", 1, 512, integer=True))
        elif v.text("mode") == "Blur":
            replacement = region.filter(ImageFilter.GaussianBlur(v.number("strength", 1, 150)))
        else:
            replacement = Image.new("RGBA", region.size, (*colored(v.text("ink"))[:3], 255))
        source.paste(replacement, rect[:2])
    return result(v, source, "pixelated" if pixelate else "redacted")


def split(v):
    source = image(v.file())
    w, h = source.size
    columns = v.number("columns", 1, min(64, w), integer=True)
    rows = v.number("rows", 1, min(64, h), integer=True)
    if columns * rows > 1024:
        raise ValueError("Choose at most 1,024 tiles.")
    tiles = {}
    for r in range(rows):
        for c in range(columns):
            box = (c * w // columns, r * h // rows, (c + 1) * w // columns, (r + 1) * h // rows)
            tiles[f"{stem(v.file())}-r{r + 1:02}-c{c + 1:02}.png"] = encoded(source.crop(box))
    return archive(stem(v.file()) + "-tiles.zip", tiles)


def palette(v, css=False):
    im = image(v.file())
    im.thumbnail((256, 256), Image.Resampling.BOX)
    samples = [p[:3] for p in im.get_flattened_data() if p[3] > 0]
    if not samples:
        raise ValueError("The image contains no visible color samples.")
    strip = Image.new("RGB", (len(samples), 1))
    strip.putdata(samples)
    quantized = strip.quantize(
        colors=v.number("count", 2, 32, integer=True),
        method=Image.Quantize.MEDIANCUT,
        dither=Image.Dither.NONE,
    ).convert("RGB")
    ordered = Counter(quantized.get_flattened_data()).most_common()
    swatches = Image.new("RGB", (max(1, len(ordered)) * 64, 48))
    lines = []
    rows = []
    for i, (rgb, n) in enumerate(ordered):
        hx = "#{:02X}{:02X}{:02X}".format(*rgb)
        swatches.paste(rgb, (64 * i, 0, 64 * (i + 1), 48))
        rows.append([hx, ", ".join(map(str, rgb)), f"{100 * n / len(samples):.1f}%"])
        lines.append(f"  --color-{i + 1}: {hx};")
    return {
        **table(["HEX", "RGB", "Image share"], rows),
        "image": data_uri("image/png", encoded(swatches)),
        "text": ":root {\n" + "\n".join(lines) + "\n}" if css else "\n".join(r[0] for r in rows),
    }


def compare(v):
    if len(v.files) != 2:
        raise ValueError("Choose two images in comparison order.")
    first, second = map(image, v.files)
    size = (max(first.width, second.width), max(first.height, second.height))
    pixels(*size)
    canvases = []
    for src in (first, second):
        # Compare RGB in premultiplied form so colors behind zero alpha do not count.
        canvas = Image.new("RGBA", size)
        canvas.paste(src, (0, 0))
        canvases.append(canvas.convert("RGBa"))
    bands = ImageChops.difference(*canvases).split()
    delta = bands[0]
    for band in bands[1:]:
        delta = ImageChops.lighter(delta, band)
    tol = v.number("tolerance", 0, 254, integer=True)
    changed = sum(delta.histogram()[tol + 1 :])
    visible = delta.point([0 if n <= tol else min(255, 55 + n * 3) for n in range(256)])
    output = ImageOps.colorize(visible, (18, 18, 25), (255, 118, 40))
    return {
        "image": data_uri("image/png", encoded(output)),
        "text": f"{changed:,} changed pixels of {size[0] * size[1]:,} ({100 * changed / (size[0] * size[1]):.2f}%)",
    }


def animated(v):
    if not 2 <= len(v.files) <= 200:
        raise ValueError("Choose 2–200 input frames in playback order.")
    first = image(v.files[0])
    size = first.size
    if size[0] * size[1] * len(v.files) > 48_000_000:
        raise ValueError("Resize the frames or use fewer than 48 million animation pixels.")
    frames = []
    for i, file in enumerate(v.files):
        src = first if i == 0 else image(file)
        canvas = Image.new("RGBA", size, colored(v.text("background")))
        frame = (
            ImageOps.fit(src, size, Image.Resampling.LANCZOS)
            if v.text("fit") == "Fill and crop"
            else ImageOps.contain(src, size, Image.Resampling.LANCZOS)
        )
        canvas.alpha_composite(frame, ((size[0] - frame.width) // 2, (size[1] - frame.height) // 2))
        frames.append(canvas.convert("RGB").quantize(256, method=Image.Quantize.MEDIANCUT))
    duration = v.number("delay", 10, 60000, integer=True)
    buf = io.BytesIO()
    frames[0].save(
        buf,
        format="GIF",
        save_all=True,
        append_images=frames[1:],
        loop=v.number("loops", 0, 65535, integer=True),
        duration=duration,
        disposal=2,
        optimize=False,
    )
    return Download("animation.gif", buf.getvalue(), "image/gif")


def ascii_art(v):
    source = image(v.file())
    columns = v.number("columns", 4, 240, integer=True)
    rows = max(1, round(columns * source.height / source.width * 0.5))
    if rows * columns > 150000:
        raise ValueError("Reduce the column count for this image.")
    background = Image.new("RGB", source.size, "white")
    background.paste(source, mask=source.getchannel("A"))
    reduced = background.resize((columns, rows), Image.Resampling.BOX)
    mono = reduced.convert("L")
    mode = v.text("mode")
    chars = "█▓▒░ " if mode == "Unicode blocks" else "@%#*+=-:. "
    lines = []
    for y in range(rows):
        cells = []
        for x in range(columns):
            ch = chars[round(mono.getpixel((x, y)) * (len(chars) - 1) / 255)]
            if mode == "Colored HTML":
                hx = "#{:02x}{:02x}{:02x}".format(*reduced.getpixel((x, y)))
                ch = f'<span style="color:{hx}">{html.escape(ch)}</span>'
            cells.append(ch)
        lines.append("".join(cells))
    text = "\n".join(lines)
    if mode == "Colored HTML":
        doc = (
            '<!doctype html><html><head><meta charset="utf-8"><title>Image to ASCII</title></head><body><pre style="font:12px/1 monospace">'
            + text
            + "</pre></body></html>"
        )
        return Download(stem(v.file()) + "-ascii.html", doc.encode(), "text/html")
    return text


TYPE = [choice("font", "Typeface", list(FAMILIES)), number("size", "Font size (px)", 32)]
PALETTE = [SOURCE, number("count", "Palette colors", 6)]
REGIONS = area("Regions as [left, top, width, height] percentages", "[[25,25,50,50]]", "regions")
STAGE = choice("stage", "Result", ["Edited image", "Source preview"])
TOOLS = [
    Tool(
        "image-redact",
        "Blur & Redact",
        redact,
        [
            SOURCE,
            REGIONS,
            choice("mode", "Treatment", ["Solid", "Blur"]),
            color("ink", "Cover color", "#000000"),
            number("strength", "Blur radius (px)", 12),
            STAGE,
        ],
        "Apply regions",
    ),
    Tool(
        "image-pixelate",
        "Pixelate",
        lambda v: redact(v, True),
        [SOURCE, REGIONS, number("strength", "Block size (px)", 12), STAGE],
        "Pixelate regions",
    ),
    Tool(
        "image-split",
        "Image Splitter",
        split,
        [SOURCE, number("columns", "Columns", 2), number("rows", "Rows", 2)],
        "Download tiles",
    ),
    Tool("color-extractor", "Color Extractor", palette, PALETTE, "Extract colors"),
    Tool("image-palette", "Palette from Image", lambda v: palette(v, True), PALETTE, "Generate palette"),
    Tool(
        "image-compare",
        "Image Compare",
        compare,
        [SOURCES, number("tolerance", "Difference tolerance (0–254)", 0)],
        "Compare images",
    ),
    Tool(
        "image-watermark",
        "Image Watermark",
        watermark,
        [
            SOURCES,
            f("text", "Watermark text", default="Proof"),
            *TYPE,
            color("ink", "Color", "#ffffff"),
            choice("position", "Position", POSITIONS),
            number("opacity", "Opacity (%)", 70),
            number("margin", "Margin (px)", 12),
        ],
        "Watermark images",
    ),
    Tool(
        "gif-maker",
        "GIF Maker",
        animated,
        [
            SOURCES,
            number("delay", "Frame delay (ms)", 200),
            number("loops", "Repeat count (0 for infinite)", 0),
            choice("fit", "Frame fit", ["Fit inside", "Fill and crop"]),
            color("background", "Background", "#ffffff"),
        ],
        "Build GIF",
    ),
    Tool(
        "meme-generator",
        "Meme Generator",
        meme,
        [
            SOURCE,
            f("top", "Top line", default="TOP TEXT"),
            f("bottom", "Bottom line", default="BOTTOM TEXT"),
            *TYPE,
        ],
        "Create meme",
    ),
    Tool(
        "add-caption",
        "Add Caption to Image",
        caption,
        [
            SOURCE,
            area("Caption", "Caption", "text"),
            *TYPE,
            choice("location", "Caption position", ["Below", "Above"]),
            color("background", "Band color", "#ffffff"),
            color("ink", "Text color", "#161616"),
            number("padding", "Padding (px)", 12),
        ],
        "Add caption",
    ),
    Tool(
        "add-text-to-image",
        "Add Text to Image",
        add_text,
        [
            SOURCE,
            area("Overlay text", "Sample", "text"),
            *TYPE,
            choice("position", "Position", [*POSITIONS, "Custom"]),
            number("x", "Custom left (%)", 10),
            number("y", "Custom top (%)", 10),
            color("ink", "Text color", "#ffffff"),
            color("outline", "Outline color", "#000000"),
            number("stroke", "Outline width (px)", 1),
        ],
        "Place text",
    ),
    Tool(
        "image-to-ascii",
        "Image to ASCII Art",
        ascii_art,
        [
            SOURCE,
            number("columns", "Text columns", 72),
            choice("mode", "Output", ["Plain ASCII", "Unicode blocks", "Colored HTML"]),
        ],
        "Convert image",
    ),
]
