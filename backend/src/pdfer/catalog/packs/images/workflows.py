"""Native-size image conversion, batch transformations, stitching and contact sheets."""

import io
import math
from pathlib import PurePosixPath

from PIL import Image, ImageDraw, ImageFont, ImageOps

from pdfer.catalog.packs.files import safe_path, unique_paths, zip_bytes
from pdfer.developer.model import Download, Tool, area, choice, field_spec, table

from .common import FONT, SOURCE, SOURCES, color, colored, encoded, image, number, pixels, result, stem

FORMATS = {
    "JPEG": ("jpg", "image/jpeg"),
    "PNG": ("png", "image/png"),
    "WebP": ("webp", "image/webp"),
    "AVIF": ("avif", "image/avif"),
}
OUTPUT = choice("format", "Output format", list(FORMATS))
QUALITY = number("quality", "Quality", 80)
MATTE = color("matte", "JPEG background", "#ffffff")
RATIO = choice(
    "ratio",
    "Crop ratio",
    ["Original", "1:1", "4:5", "5:4", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16", "21:9", "Custom"],
)
CUSTOM = field_spec("custom", "Custom ratio (width:height)", default="3:2")
ANCHOR = choice("anchor", "Crop anchor", ["Center", "Top", "Bottom", "Left", "Right"])
FLIP = choice("flip", "Mirror", ["None", "Horizontal", "Vertical", "Both"])
TURNS = choice("turn", "Clockwise quarter turn", ["0", "90", "180", "270"])
FOLDER = field_spec("folder", "Choose a folder, including subfolders", "directory", accept="image/*")
IMAGES = {
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".avif",
    ".bmp",
    ".tif",
    ".tiff",
    ".gif",
    ".heic",
    ".heif",
    ".ico",
    ".jfif",
}


def encode_image(im, fmt, quality, matte):
    options = {}
    if fmt == "JPEG":
        flat = Image.new("RGB", im.size, colored(matte)[:3])
        flat.paste(im, mask=im.getchannel("A"))
        im = flat
    if fmt == "PNG":
        options["compress_level"] = round(9 * (quality - 1) / 99)
    else:
        options["quality"] = quality
    if fmt == "AVIF":
        options["speed"] = 7
    stream = io.BytesIO()
    im.info.clear()
    im.save(stream, format=fmt.upper(), **options)
    return stream.getvalue()


def convert(v, suffix="converted"):
    file = v.file()
    fmt = v.text("format")
    ext, media = FORMATS[fmt]
    data = encode_image(image(file), fmt, v.number("quality", 1, 100, integer=True), v.text("matte"))
    return Download(f"{stem(file)}-{suffix}.{ext}", data, media)


def batch(v, fn, ext, media, name, *, always_zip=False, images_only=False):
    files = v.files
    if images_only:
        files = [
            f for f in files if PurePosixPath(f.name).suffix.lower() in IMAGES or f.media.startswith("image/")
        ]
    if not files:
        raise ValueError("Choose at least one supported image.")
    names = unique_paths([str(PurePosixPath(safe_path(f.name)).with_suffix("." + ext)) for f in files])
    if len(files) == 1 and not always_zip:
        return Download(PurePosixPath(names[0]).name, fn(image(files[0])), media)
    entries = ((path, fn(image(file))) for path, file in zip(names, files, strict=True))
    return Download(name + ".zip", zip_bytes(entries, compress=False), "application/zip")


def compress_folder(v):
    fmt = v.text("format")
    q = v.number("quality", 1, 100, integer=True)
    ext, media = FORMATS[fmt]
    return batch(
        v,
        lambda im: encode_image(im, fmt, q, v.text("matte")),
        ext,
        media,
        "compressed-images",
        always_zip=True,
        images_only=True,
    )


def rotate(im, turn, flip):
    turns = {90: Image.Transpose.ROTATE_270, 180: Image.Transpose.ROTATE_180, 270: Image.Transpose.ROTATE_90}
    if turn in turns:
        im = im.transpose(turns[turn])
    if flip in ("Horizontal", "Both"):
        im = ImageOps.mirror(im)
    if flip in ("Vertical", "Both"):
        im = ImageOps.flip(im)
    return im


def straighten(v):
    im = rotate(image(v.file()), int(v.text("turn")), v.text("flip"))
    degrees = v.number("angle", -45, 45)
    if degrees:
        expand = v.text("bounds") == "Expand canvas"
        if expand:
            rad = math.radians(abs(degrees))
            pixels(
                math.ceil(im.width * math.cos(rad) + im.height * math.sin(rad)) + 2,
                math.ceil(im.width * math.sin(rad) + im.height * math.cos(rad)) + 2,
            )
        im = im.rotate(-degrees, Image.Resampling.BICUBIC, expand=expand)
    return result(v, im, "straightened")


def crop_ratio(v, im):
    value = v.text("ratio")
    if value == "Original":
        return im
    try:
        a, b = (float(x) for x in (v.text("custom") if value == "Custom" else value).split(":"))
        ratio = a / b
    except (ValueError, ZeroDivisionError):
        raise ValueError("Enter a ratio such as 3:2.") from None
    if not all(math.isfinite(x) and x > 0 for x in (a, b, ratio)):
        raise ValueError("Ratio values must be positive finite numbers.")
    w, h = im.size
    if w / h > ratio:
        w = max(1, round(h * ratio))
    else:
        h = max(1, round(w / ratio))
    x = {"Left": 0, "Right": im.width - w}.get(v.text("anchor"), (im.width - w) // 2)
    y = {"Top": 0, "Bottom": im.height - h}.get(v.text("anchor"), (im.height - h) // 2)
    return im.crop((x, y, x + w, y + h))


def transform(v):
    def apply(im):
        im = rotate(im, int(v.text("turn") or 0), v.text("flip"))
        crop = crop_ratio(v, im)
        border = v.number("border", 0, 1000, integer=True) if "border" in v.values else 0
        if border:
            pixels(crop.width + border * 2, crop.height + border * 2)
            crop = ImageOps.expand(crop, border, colored(v.text("frame")))
        return encoded(crop)

    return batch(v, apply, "png", "image/png", "transformed-images")


def dimensions(v):
    if not v.files:
        return {"text": "Choose an image to inspect its dimensions."}
    im = image(v.file())
    w, h = im.size
    divisor = math.gcd(w, h)
    return table(
        ["Width (px)", "Height (px)", "Aspect ratio", "Megapixels", "Bytes"],
        [[w, h, f"{w // divisor}:{h // divisor}", round(w * h / 1_000_000, 6), len(v.file().content)]],
    )


def sizes(files):
    # Measure EXIF-oriented source geometry first, then paint each source individually.
    for f in files:
        im = image(f)
        yield im.size


def stitch(v):
    if not v.files:
        raise ValueError("Choose pictures in their output order.")
    files = sorted(v.files, key=lambda f: f.name.casefold()) if v.text("order") == "Filename" else v.files
    measured = list(sizes(files))
    horizontal = v.text("direction") == "Horizontal"
    widths, heights = zip(*measured, strict=True)
    gap = v.number("gap", 0, 1000, integer=True)
    axis_gap = gap * (len(files) - 1)
    w, h = (sum(widths) + axis_gap, max(heights)) if horizontal else (max(widths), sum(heights) + axis_gap)
    pixels(w, h)
    canvas = Image.new(
        "RGBA", (w, h), (0, 0, 0, 0) if v.text("back") == "Transparent" else colored(v.text("background"))
    )
    offset = 0
    for f in files:
        im = image(f)
        room = h - im.height if horizontal else w - im.width
        cross = {"Start": 0, "Center": room // 2, "End": room}[v.text("align")]
        canvas.alpha_composite(im, (offset, cross) if horizontal else (cross, offset))
        offset += (im.width if horizontal else im.height) + gap
    return result(v, canvas, "joined")


def contact(v):
    if not v.files:
        raise ValueError("Choose images for the sheet.")
    columns = min(v.number("columns", 1, 30, integer=True), len(v.files))
    w, h = (v.number(k, 16, 3000, integer=True) for k in ("width", "height"))
    gap = v.number("gap", 0, 160, integer=True)
    size = v.number("font", 6, 160, integer=True)
    caption_h = 0 if v.text("caption") == "None" else size + max(6, size // 2)
    sheet = (
        columns * w + (columns + 1) * gap,
        math.ceil(len(v.files) / columns) * (h + caption_h + gap) + gap,
    )
    pixels(*sheet)
    canvas = Image.new("RGBA", sheet, colored(v.text("background")))
    font = ImageFont.truetype(str(FONT / "DejaVuSans.ttf"), size)
    captions = v.text("captions").splitlines()
    for index, f in enumerate(v.files):
        x = gap + index % columns * (w + gap)
        y = gap + index // columns * (h + caption_h + gap)
        im = image(f)
        thumb = (
            ImageOps.fit(im, (w, h), method=Image.Resampling.LANCZOS)
            if v.text("fit") == "Fill cell"
            else ImageOps.contain(im, (w, h), method=Image.Resampling.LANCZOS)
        )
        canvas.alpha_composite(thumb, (x + (w - thumb.width) // 2, y + (h - thumb.height) // 2))
        if caption_h:
            label = (
                captions[index]
                if v.text("caption") == "Custom per cell" and index < len(captions)
                else PurePosixPath(f.name).name
            )
            # Draw on a separate strip so long captions cannot spill into a neighboring cell.
            strip = Image.new("RGBA", (w, caption_h))
            ImageDraw.Draw(strip).text(
                (w // 2, caption_h // 2), label, anchor="mm", font=font, fill=colored(v.text("ink"))
            )
            canvas.alpha_composite(strip, (x, y + h))
    return result(v, canvas, "contact-sheet")


def stitch_tool(slug, name, direction):
    fields = [
        SOURCES,
        choice("direction", "Direction", ["Horizontal", "Vertical"], direction),
        choice("align", "Align shorter images", ["Start", "Center", "End"]),
        number("gap", "Gap (px)", 0),
        choice("back", "Background", ["Transparent", "Solid"]),
        color("background", "Background color", "#ffffff"),
        choice("order", "Image order", ["Selection order", "Filename"]),
    ]
    return Tool(slug, name, stitch, fields, "Join images")


TOOLS = [
    Tool("image-convert", "Image Converter", convert, [SOURCE, OUTPUT, QUALITY, MATTE], "Convert image"),
    Tool("image-compress", "Image Compressor", lambda v: convert(v, "compressed"), [SOURCE, OUTPUT, QUALITY, MATTE], "Compress image"),
    Tool(
        "batch-compress",
        "Batch Compressor",
        compress_folder,
        [FOLDER, SOURCES, OUTPUT, QUALITY, MATTE],
        "Compress images",
    ),
    Tool(
        "image-rotate",
        "Image Rotator",
        straighten,
        [
            SOURCE,
            TURNS,
            FLIP,
            number("angle", "Straighten (degrees)", 0),
            choice("bounds", "Output canvas", ["Expand canvas", "Keep source dimensions"]),
        ],
        "Rotate image",
    ),
    Tool(
        "batch-crop",
        "Batch Crop to Ratio",
        transform,
        [SOURCES, {**RATIO, "default": "1:1"}, CUSTOM, ANCHOR],
        "Crop images",
    ),
    Tool(
        "image-transform",
        "Rotate, Flip & Crop (Batch)",
        transform,
        [
            SOURCES,
            TURNS,
            FLIP,
            RATIO,
            CUSTOM,
            ANCHOR,
            number("border", "Frame width (px)", 0),
            color("frame", "Frame color", "#ffffff"),
        ],
        "Transform images",
    ),
    Tool("image-dimensions", "Image Dimensions", dimensions, [SOURCE], "Inspect image", live=True),
    stitch_tool("image-combine", "Image Combiner", "Horizontal"),
    stitch_tool("screenshot-stitch-vertical", "Stitch Screenshots (Vertical)", "Vertical"),
    stitch_tool("screenshot-stitch-horizontal", "Stitch Images (Side by Side)", "Horizontal"),
    Tool(
        "contact-sheet",
        "Contact Sheet",
        contact,
        [
            SOURCES,
            number("columns", "Columns", 4),
            number("width", "Cell width (px)", 240),
            number("height", "Photo height (px)", 160),
            number("gap", "Gap (px)", 12),
            choice("fit", "Photo fitting", ["Fit inside", "Fill cell"]),
            choice("caption", "Captions", ["Filename", "Custom per cell", "None"]),
            area("Captions in selection order, one per line", "", "captions"),
            number("font", "Caption size (px)", 16),
            color("ink", "Caption color", "#273a37"),
            color("background", "Sheet color", "#ffffff"),
        ],
        "Make contact sheet",
    ),
    Tool("photo-editor", "Photo Editor", None, [SOURCE], "Edit photo"),
    Tool("image-viewer", "Image Viewer", None, [SOURCES], "View images"),
]
