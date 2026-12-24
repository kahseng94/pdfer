"""Local application assets, color conversions and CSS layout calculations."""

import colorsys
import io
import json
import math
import re
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

from PIL import Image, ImageColor, ImageDraw, ImageFont, ImageOps, UnidentifiedImageError
from pygments import lex
from pygments.lexers import get_lexer_by_name
from pygments.styles import get_style_by_name

from ..model import Download, Tool, area, choice, data_uri, field_spec as f, table, upload

GROUP = "Graphics and CSS layout"
FONT = Path(__file__).resolve().parents[2] / "fonts"
IMAGE = upload("Source image", accept="image/*")
PICK = f("background", "Background color", "color", "#245c53")
INK = f("ink", "Text color", "color", "#ffffff")


def pixels(width, height):
    if min(width, height) < 1 or max(width, height) > 12000 or width * height > 24000000:
        raise ValueError("Use positive dimensions under 12,000 pixels per side and 24 megapixels.")


def image(file):
    try:
        with Image.open(io.BytesIO(file.content)) as original:
            pixels(*original.size)
            return ImageOps.exif_transpose(original).convert("RGBA")
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise ValueError(f"Could not read {file.name} as an image.") from exc


def colored(value):
    try:
        return ImageColor.getcolor(value, "RGBA")
    except ValueError:
        raise ValueError("Enter a CSS color or hexadecimal color value.") from None


def encoded(im, fmt="PNG"):
    out = io.BytesIO()
    im.save(out, fmt)
    return out.getvalue()


def archive(name, entries):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zipped:
        for key, data in entries.items():
            zipped.writestr(key, data)
    return Download(name, out.getvalue(), "application/zip")


def fit_label(canvas, text, ink):
    if not text:
        return
    width, height = canvas.size
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.truetype(str(FONT / "DejaVuSans.ttf"), max(1, min(512, round(height * 0.5))))
    box = draw.textbbox((0, 0), text, font=font)
    factor = min(1, width * 0.85 / max(1, box[2] - box[0]), height * 0.8 / max(1, box[3] - box[1]))
    if factor < 1:
        font = font.font_variant(size=max(1, int(font.size * factor)))
    box = draw.textbbox((0, 0), text, font=font)
    draw.text(((width - box[2] - box[0]) / 2, (height - box[3] - box[1]) / 2), text, fill=ink, font=font)


def icon_source(v):
    if v.files:
        return image(v.files[0])
    im = Image.new("RGBA", (1024, 1024), colored(v.text("background")))
    text = v.text("letter").strip()
    if not 1 <= len(text) <= 6:
        raise ValueError("Choose an image or enter up to six characters.")
    fit_label(im, text, colored(v.text("ink")))
    return im


def square(source, size, solid=False):
    target = Image.new("RGBA", (size, size), "white" if solid else (0, 0, 0, 0))
    centered = ImageOps.contain(source, (size, size), Image.Resampling.LANCZOS)
    target.alpha_composite(centered, ((size - centered.width) // 2, (size - centered.height) // 2))
    return target.convert("RGB") if solid else target


def favicons(v):
    origin = icon_source(v)
    ico = io.BytesIO()
    square(origin, 256).save(
        ico, "ICO", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    )
    entries = {"favicon.ico": ico.getvalue()}
    for size, name in [
        (16, "favicon-16.png"),
        (32, "favicon-32.png"),
        (180, "apple-touch-icon.png"),
        (192, "icon-192.png"),
        (512, "icon-512.png"),
    ]:
        entries[name] = encoded(square(origin, size, size == 180))
    entries["site.webmanifest"] = json.dumps(
        {"icons": [{"src": f"icon-{n}.png", "sizes": f"{n}x{n}", "type": "image/png"} for n in (192, 512)]},
        indent=2,
    )
    return archive("favicons.zip", entries)


def app_icons(v):
    origin = image(v.file())
    entries = {}
    items = []
    for idiom, pairs in {
        "iphone": [(20, 2), (20, 3), (29, 2), (29, 3), (40, 2), (40, 3), (60, 2), (60, 3)],
        "ipad": [(20, 1), (20, 2), (29, 1), (29, 2), (40, 1), (40, 2), (76, 1), (76, 2), (83.5, 2)],
        "ios-marketing": [(1024, 1)],
    }.items():
        for size, scale in pairs:
            px = int(size * scale)
            name = f"{idiom}-{size}@{scale}x.png"
            entries["AppIcon.appiconset/" + name] = encoded(square(origin, px, True))
            items.append({"idiom": idiom, "size": f"{size}x{size}", "scale": f"{scale}x", "filename": name})
    entries["AppIcon.appiconset/Contents.json"] = json.dumps(
        {"images": items, "info": {"author": "pdfer", "version": 1}}, indent=2
    )
    for bucket, size in [("mdpi", 48), ("hdpi", 72), ("xhdpi", 96), ("xxhdpi", 144), ("xxxhdpi", 192)]:
        entries[f"android/res/mipmap-{bucket}/ic_launcher.png"] = encoded(square(origin, size))
    entries["android/play-store-512.png"] = encoded(square(origin, 512))
    return archive("app-icons.zip", entries)


def sprites(v):
    if not v.files or len(v.files) > 256:
        raise ValueError("Choose 1–256 images.")
    images = []
    total = 0
    for file in v.files:
        im = image(file)
        total += im.width * im.height
        if total > 24000000:
            raise ValueError("Use source images totaling at most 24 megapixels.")
        images.append(im)
    columns = min(len(images), v.number("columns", 1, 64, integer=True))
    gap = v.number("gap", 0, 128, integer=True)
    w = max(im.width for im in images)
    h = max(im.height for im in images)
    rows = math.ceil(len(images) / columns)
    size = (columns * (w + gap) - gap, rows * (h + gap) - gap)
    pixels(*size)
    canvas = Image.new("RGBA", size)
    frames = {}
    css = []
    for i, (file, im) in enumerate(zip(v.files, images)):
        x = i % columns * (w + gap)
        y = i // columns * (h + gap)
        canvas.alpha_composite(im, (x, y))
        stem = re.sub(r"[^a-z0-9_-]+", "-", Path(file.name).stem.lower()).strip("-") or "image"
        name = stem
        n = 1
        while name in frames:
            n += 1
            name = f"{stem}-{n}"
        frames[name] = {"x": x, "y": y, "width": im.width, "height": im.height}
        css.append(
            f".sprite-{name} {{ display:inline-block; width:{im.width}px; height:{im.height}px; background:url('sprites.png') {-x}px {-y}px no-repeat; }}"
        )
    return archive(
        "sprites.zip",
        {
            "sprites.png": encoded(canvas),
            "sprites.css": "\n".join(css),
            "sprites.json": json.dumps(frames, indent=2),
        },
    )


def placeholder(v):
    w, h = (v.number(k, 1, 12000, integer=True) for k in ("width", "height"))
    pixels(w, h)
    txt = v.text("label") or f"{w} × {h}"
    if len(txt) > 250:
        raise ValueError("Use a label of at most 250 characters.")
    bg, ink = colored(v.text("background")), colored(v.text("ink"))
    fmt = v.text("format")
    if fmt == "SVG":
        hx = lambda c: "#{:02x}{:02x}{:02x}".format(*c[:3])
        svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><rect width="100%" height="100%" fill="{hx(bg)}"/><text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-size="{min(h * 0.45, w * 1.35 / max(1, len(txt))):.2f}" fill="{hx(ink)}">{escape(txt)}</text></svg>'
        return Download("placeholder.svg", svg.encode(), "image/svg+xml")
    im = Image.new("RGB", (w, h), bg[:3])
    fit_label(im, txt, ink[:3])
    return Download(
        "placeholder." + ({"JPEG": "jpg"}.get(fmt, fmt.lower())), encoded(im, fmt), "image/" + fmt.lower()
    )


def code_image(v):
    code = v.text().expandtabs(4)
    lines = code.splitlines() or [""]
    if len(lines) > 400 or max(map(len, lines)) > 600:
        raise ValueError("Limit code to 400 lines and 600 characters per line.")
    font = ImageFont.truetype(str(FONT / "DejaVuSansMono.ttf"), v.number("size", 8, 58, integer=True))
    style = get_style_by_name(v.text("theme"))
    lexer = get_lexer_by_name(v.text("language"), stripnl=False, ensurenl=False)
    lineheight = math.ceil(font.size * 1.48)
    pad = 24
    gutter = round(font.getlength(str(len(lines)) + "  ")) if v.text("numbers") == "Show" else 0
    width = math.ceil(max(font.getlength(line) for line in lines)) + 2 * pad + gutter
    height = lineheight * len(lines) + 2 * pad
    pixels(width, height)
    im = Image.new("RGB", (width, height), style.background_color)
    draw = ImageDraw.Draw(im)
    if gutter:
        for i in range(len(lines)):
            draw.text((pad, pad + i * lineheight), str(i + 1), font=font, fill="#8a8a8a")
    x = pad + gutter
    y = pad
    for token, s in lex(code, lexer):
        color = style.style_for_token(token)["color"]
        fill = ("#" + color) if color else ("#e8e8e8" if v.text("theme") == "monokai" else "#262626")
        for i, line in enumerate(s.split("\n")):
            if i:
                x = pad + gutter
                y += lineheight
            if line:
                draw.text((x, y), line, font=font, fill=fill)
                x += font.getlength(line)
    return Download("code.png", encoded(im), "image/png")


def linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def gamma(c):
    return 12.92 * c if c <= 0.0031308 else 1.055 * max(0, c) ** (1 / 2.4) - 0.055


def rgb_of(value):
    value = value.strip().lower()
    match = re.fullmatch(r"(oklch|hsv|hsl|rgb)\((.+)\)", value)
    if not match:
        return tuple(k / 255 for k in colored(value))
    kind, fields = match.groups()
    fields = fields.replace(",", " ").replace("/", " ").split()
    if len(fields) not in (3, 4):
        raise ValueError("Use three color components and an optional alpha.")
    a, b, c = fields[:3]
    frac = lambda s: float(s.rstrip("%")) / (100 if s.endswith("%") else 1)
    alpha = frac(fields[3]) if len(fields) == 4 else 1
    if kind == "rgb":
        rgb = [frac(k) if k.endswith("%") else float(k) / 255 for k in (a, b, c)]
    elif kind in ("hsl", "hsv"):
        h = float(a.removesuffix("deg")) % 360 / 360
        rgb = (
            colorsys.hls_to_rgb(h, frac(c), frac(b))
            if kind == "hsl"
            else colorsys.hsv_to_rgb(h, frac(b), frac(c))
        )
    else:
        l = frac(a)
        ch = float(b)
        h = math.radians(float(c.removesuffix("deg")))
        aa = ch * math.cos(h)
        bb = ch * math.sin(h)
        p = (l + 0.3963377774 * aa + 0.2158037573 * bb) ** 3
        q = (l - 0.1055613458 * aa - 0.0638541728 * bb) ** 3
        s = (l - 0.0894841775 * aa - 1.291485548 * bb) ** 3
        rgb = [
            gamma(4.0767416621 * p - 3.3077115913 * q + 0.2309699292 * s),
            gamma(-1.2684380046 * p + 2.6097574011 * q - 0.3413193965 * s),
            gamma(-0.0041960863 * p - 0.7034186147 * q + 1.707614701 * s),
        ]
    if not all(math.isfinite(x) for x in (*rgb, alpha)):
        raise ValueError("Use finite color components.")
    return tuple(max(0, min(1, n)) for n in (*rgb, alpha))


def color(v):
    r, g, b, a = rgb_of(v.text().strip() or v.text("pick"))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    hh, ss, vv = colorsys.rgb_to_hsv(r, g, b)
    rr, gg, bb = map(linear, (r, g, b))
    p = (0.4122214708 * rr + 0.5363325363 * gg + 0.0514459929 * bb) ** (1 / 3)
    q = (0.2119034982 * rr + 0.6806995451 * gg + 0.1073969566 * bb) ** (1 / 3)
    t = (0.0883024619 * rr + 0.2817188376 * gg + 0.6299787005 * bb) ** (1 / 3)
    L = 0.2104542553 * p + 0.793617785 * q - 0.0040720468 * t
    A = 1.9779984951 * p - 2.428592205 * q + 0.4505937099 * t
    B = 0.0259040371 * p + 0.7827717662 * q - 0.808675766 * t
    rgb = [round(c * 255) for c in (r, g, b)]
    alpha = f" / {a:.3g}" if a < 1 else ""
    return table(
        ["Format", "Value"],
        [
            ("HEX", "#" + "".join(f"{c:02x}" for c in rgb + ([round(a * 255)] if a < 1 else []))),
            ("RGB", f"rgb({' '.join(map(str, rgb))}{alpha})"),
            ("HSL", f"hsl({h * 360:.2f} {s * 100:.2f}% {l * 100:.2f}%{alpha})"),
            ("HSV", f"hsv({hh * 360:.2f} {ss * 100:.2f}% {vv * 100:.2f}%{alpha})"),
            (
                "OKLCH",
                f"oklch({L:.5f} {math.hypot(A, B):.5f} {math.degrees(math.atan2(B, A)) % 360:.2f}{alpha})",
            ),
        ],
    )


def contrast(v):
    def lum(color):
        return sum(k * linear(c) for k, c in zip((0.2126, 0.7152, 0.0722), color))

    fg, bg = (rgb_of(v.text(k)) for k in ("fg", "bg"))
    back = [bg[i] * bg[3] + 1 - bg[3] for i in range(3)]
    front = [fg[i] * fg[3] + back[i] * (1 - fg[3]) for i in range(3)]
    low, high = sorted((lum(front), lum(back)))
    ratio = (high + 0.05) / (low + 0.05)
    return {
        "text": f"{ratio:.2f}:1",
        **table(
            ["WCAG 2 text", "AA", "AAA"],
            [
                ["Normal", "Pass" if ratio >= 4.5 else "Fail", "Pass" if ratio >= 7 else "Fail"],
                ["Large", "Pass" if ratio >= 3 else "Fail", "Pass" if ratio >= 4.5 else "Fail"],
            ],
        ),
    }


def clamp(v):
    a, b, w1, w2, root = [v.number(k, 0.001) for k in ("min", "max", "from", "to", "root")]
    if w2 <= w1:
        raise ValueError("The upper viewport width must exceed the lower one.")
    m = (b - a) / (w2 - w1)
    offset = a - m * w1
    return f"clamp({min(a, b) / root:.6g}rem, {offset / root:.6g}rem {'+' if m >= 0 else '-'} {abs(m) * 100:.6g}vw, {max(a, b) / root:.6g}rem)"


def units(v, viewport=False):
    size = v.number("value")
    if viewport:
        w, h = v.number("width", 1), v.number("height", 1)
        factors = {"px": 1, "vw": w / 100, "vh": h / 100, "vmin": min(w, h) / 100, "vmax": max(w, h) / 100}
    else:
        factors = {"px": 1, "rem": v.number("root", 0.001), "em": v.number("parent", 0.001)}
    px = size * factors[v.text("unit")]
    return table(["Unit", "Value"], [(k, f"{px / n:.8g}{k}") for k, n in factors.items()])


def grid(v):
    value, step = v.number("value"), v.number("step", 0.001)
    return table(
        ["Snap", "Pixels"],
        [
            (k, round(fn(value / step) * step, 8))
            for k, fn in [("Down", math.floor), ("Nearest", lambda x: math.floor(x + 0.5)), ("Up", math.ceil)]
        ],
    )


def golden(v):
    size = v.number("value", 0.001)
    phi = (1 + math.sqrt(5)) / 2
    return {
        "text": f"Long segment: {size / phi:.5g}\nShort segment: {size - size / phi:.5g}",
        **table(
            ["Scale step", "Size"],
            [
                (i, round(size * phi**i, 4))
                for i in range(
                    -v.number("steps", 1, 12, integer=True), v.number("steps", 1, 12, integer=True) + 1
                )
            ],
        ),
    }


def num(k, label, default):
    return f(k, label, "number", default)


TOOLS = [
    Tool(
        "favicon-generator",
        "Favicon Generator",
        favicons,
        [IMAGE, f("letter", "Letter or initials", default="A"), PICK, INK],
        "Create favicon pack",
    ),
    Tool("app-icon-generator", "App Icon Generator", app_icons, [IMAGE], "Create app icon pack"),
    Tool(
        "sprite-sheet-generator",
        "Sprite Sheet Generator",
        sprites,
        [
            upload("Images", multiple=True, accept="image/*"),
            num("columns", "Maximum columns", 4),
            num("gap", "Gap (pixels)", 2),
        ],
        "Build sprite sheet",
    ),
    Tool(
        "placeholder-image",
        "Placeholder Image Generator",
        placeholder,
        [
            num("width", "Width", 640),
            num("height", "Height", 360),
            PICK,
            INK,
            f("label", "Label (optional)"),
            choice("format", "Format", ["PNG", "JPEG", "WebP", "SVG"]),
        ],
        "Create image",
    ),
    Tool(
        "image-to-base64",
        "Image to Base64",
        lambda v: data_uri(v.file().media, v.file().content),
        [IMAGE],
        "Encode image",
    ),
    Tool(
        "code-to-image",
        "Code to Image",
        code_image,
        [
            area("Code", "const answer = 42;"),
            choice(
                "language",
                "Language",
                [
                    "javascript",
                    "typescript",
                    "python",
                    "json",
                    "sql",
                    "html",
                    "css",
                    "bash",
                    "go",
                    "rust",
                    "text",
                ],
            ),
            choice("theme", "Theme", ["monokai", "friendly", "default"]),
            num("size", "Font size", 18),
            choice("numbers", "Line numbers", ["Show", "Hide"]),
        ],
        "Render PNG",
    ),
    Tool(
        "color-tools",
        "Color Picker",
        color,
        [f("pick", "Pick a color", "color", "#245c53"), f("input", "Or enter HEX, RGB, HSL, HSV or OKLCH")],
        "Convert color",
        live=True,
    ),
    Tool(
        "contrast-checker",
        "Contrast Checker",
        contrast,
        [f("fg", "Text color", "color", "#202020"), f("bg", "Background color", "color", "#ffffff")],
        "Check contrast",
        live=True,
    ),
    Tool(
        "clamp-generator",
        "CSS clamp() Generator",
        clamp,
        [
            num("min", "Starting size (px)", 16),
            num("max", "Ending size (px)", 32),
            num("from", "Lower viewport (px)", 320),
            num("to", "Upper viewport (px)", 1280),
            num("root", "Root size (px)", 16),
        ],
        "Generate CSS",
    ),
    Tool(
        "px-to-rem",
        "px ⇄ rem / em Converter",
        units,
        [
            num("value", "Value", 24),
            choice("unit", "Input unit", ["px", "rem", "em"]),
            num("root", "Root font (px)", 16),
            num("parent", "Parent font (px)", 16),
        ],
        "Convert",
    ),
    Tool(
        "viewport-calculator",
        "Viewport Unit Calculator",
        lambda v: units(v, True),
        [
            num("value", "Value", 50),
            choice("unit", "Input unit", ["vw", "vh", "vmin", "vmax", "px"]),
            num("width", "Viewport width", 1280),
            num("height", "Viewport height", 720),
        ],
        "Convert",
    ),
    Tool(
        "grid-calculator",
        "8px Grid Calculator",
        grid,
        [num("value", "Size (px)", 26), num("step", "Grid step (px)", 8)],
        "Snap to grid",
    ),
    Tool(
        "golden-ratio",
        "Golden Ratio Calculator",
        golden,
        [num("value", "Base size", 100), num("steps", "Scale steps", 3)],
        "Calculate",
    ),
]
