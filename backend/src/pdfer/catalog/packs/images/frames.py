"""Photo framing, screenshot mockups and vector-style marks burned into raster exports."""

import json
import math

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

from pdfer.developer.model import Tool, area, choice, field_spec as f

from .common import FONT, SOURCE, color, colored, image, number, pixels, result

FRAMES = ["Plain", "Browser", "macOS", "Windows", "Phone", "Laptop"]


def rounded(src, radius):
    radius = min(radius, min(src.size) // 2)
    if radius <= 0:
        return src
    scale = 3 if src.width * src.height < 1_000_000 else 1
    mask = Image.new("L", (src.width * scale, src.height * scale), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, mask.width - 1, mask.height - 1), radius=radius * scale, fill=255
    )
    if scale > 1:
        mask = mask.resize(src.size, Image.Resampling.LANCZOS)
    out = src.copy()
    out.putalpha(ImageChops.multiply(src.getchannel("A"), mask))
    return out


def circle_crop(v):
    src = image(v.file())
    side = min(src.size)
    x = round((src.width - side) * v.number("x", 0, 100) / 100)
    y = round((src.height - side) * v.number("y", 0, 100) / 100)
    crop = src.crop((x, y, x + side, y + side))
    scale = 3 if side <= 1000 else 1
    mask = Image.new("L", (side * scale, side * scale))
    ImageDraw.Draw(mask).ellipse((0, 0, mask.width - 1, mask.height - 1), fill=255)
    if scale > 1:
        mask = mask.resize(crop.size, Image.Resampling.LANCZOS)
    crop.putalpha(ImageChops.multiply(crop.getchannel("A"), mask))
    return result(v, crop, "circle")


def backdrop(src, padding, background, shadow):
    size = (src.width + padding * 2, src.height + padding * 2)
    pixels(*size)
    out = Image.new("RGBA", size, background)
    if shadow and padding:
        matte = Image.new("L", size)
        matte.paste(src.getchannel("A"), (padding, padding + min(padding // 3, max(1, shadow // 2))))
        matte = matte.filter(ImageFilter.GaussianBlur(min(shadow, padding))).point(lambda n: n * 0.40)
        dark = Image.new("RGBA", size, (0, 0, 0, 0))
        dark.putalpha(matte)
        out.alpha_composite(dark)
    out.alpha_composite(src, (padding, padding))
    return out


def border(v):
    src = rounded(image(v.file()), v.number("radius", 0, 4000, integer=True))
    stroke = v.number("border", 0, 1000, integer=True)
    pixels(src.width + 2 * stroke, src.height + 2 * stroke)
    if stroke:
        framed = Image.new(
            "RGBA", (src.width + 2 * stroke, src.height + 2 * stroke), colored(v.text("bordercolor"))
        )
        framed.alpha_composite(src, (stroke, stroke))
        src = rounded(
            framed,
            v.number("radius", 0, 4000, integer=True) + stroke
            if v.number("radius", 0, 4000, integer=True)
            else 0,
        )
    return result(
        v,
        backdrop(
            src,
            v.number("padding", 0, 1500, integer=True),
            colored(v.text("background")),
            v.number("shadow", 0, 150, integer=True),
        ),
        "frame",
    )


def annotate(src, raw):
    try:
        marks = json.loads(raw)
    except json.JSONDecodeError:
        raise ValueError("Supply the screenshot annotations as a list.") from None
    if not isinstance(marks, list) or len(marks) > 100:
        raise ValueError("Use a maximum of 100 annotations.")
    out = src.copy()
    width, height = src.size
    for item in marks:
        if not isinstance(item, dict):
            raise ValueError("Invalid annotation.")
        try:
            x, y, x2, y2 = (float(item[k]) for k in ("x", "y", "x2", "y2"))
            if not all(math.isfinite(n) and 0 <= n <= 100 for n in (x, y, x2, y2)):
                raise ValueError
            ink = colored(item.get("color", "#e23351"))
            weight = int(item.get("width", 3))
            if not 1 <= weight <= 100:
                raise ValueError
        except (TypeError, ValueError, KeyError):
            raise ValueError(
                "Use valid percentage coordinates, a color and a line width between 1 and 100."
            ) from None
        a = (round(x * (width - 1) / 100), round(y * (height - 1) / 100))
        b = (round(x2 * (width - 1) / 100), round(y2 * (height - 1) / 100))
        bounds = (min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1]))
        layer = Image.new("RGBA", src.size)
        draw = ImageDraw.Draw(layer)
        kind = item.get("kind")
        if kind == "Rectangle":
            draw.rectangle(bounds, outline=ink, width=weight)
        elif kind == "Highlight":
            draw.rectangle(bounds, fill=(*ink[:3], 105))
        elif kind == "Arrow":
            draw.line([a, b], fill=ink, width=weight)
            theta = math.atan2(b[1] - a[1], b[0] - a[0])
            length = min(max(4, weight * 4), math.dist(a, b))
            draw.polygon(
                [b]
                + [
                    (b[0] - length * math.cos(theta + d), b[1] - length * math.sin(theta + d))
                    for d in (-0.5, 0.5)
                ],
                fill=ink,
            )
        elif kind == "Text":
            text = item.get("text", "")
            if not isinstance(text, str) or not text.strip() or len(text) > 300:
                raise ValueError("Enter up to 300 characters for an annotation.")
            font = ImageFont.truetype(str(FONT / "DejaVuSans.ttf"), max(8, weight * 5))
            draw.text(a, text, font=font, fill=ink, stroke_width=1, stroke_fill=(255, 255, 255, 230))
        else:
            raise ValueError("Choose a listed annotation type.")
        out = Image.alpha_composite(out, layer)
    return out


def title_text(draw, xy, title, font, ink, max_width):
    if len(title) > 200:
        raise ValueError("Use a window title of at most 200 characters.")
    if max_width < 12:
        return
    if draw.textlength(title, font=font) > max_width:
        while title and draw.textlength(title + "…", font=font) > max_width:
            title = title[:-1]
        title += "…"
    if title:
        draw.text(xy, title, font=font, fill=ink, anchor="lm")


def framed(src, kind, title):
    if kind == "Plain":
        return src
    w, h = src.size
    if kind == "Phone":
        inset = max(5, round(min(w, h) * 0.04))
        crown = max(12, round(min(w, h) * 0.10))
        chin = max(10, crown // 2)
        size = (w + 2 * inset, h + crown + chin)
        pixels(*size)
        frame = Image.new("RGBA", size)
        d = ImageDraw.Draw(frame)
        d.rounded_rectangle(
            (0, 0, size[0] - 1, size[1] - 1),
            radius=max(5, inset * 2),
            fill="#191c21",
            outline="#687079",
            width=max(1, inset // 4),
        )
        frame.alpha_composite(rounded(src, min(inset * 2, w // 2, h // 2)), (inset, crown))
        cx = size[0] / 2
        span = max(1, min(w * 0.16, crown * 2))
        d.line((cx - span / 2, crown / 2, cx + span / 2, crown / 2), fill="#484c53", width=max(1, crown // 7))
        span = max(1, min(size[0] * 0.28, w))
        d.line(
            (cx - span / 2, size[1] - chin / 2, cx + span / 2, size[1] - chin / 2),
            fill="#e5e7eb",
            width=max(1, chin // 6),
        )
        return frame
    if kind == "Laptop":
        inset = max(5, round(min(w, h) * 0.035))
        overhang = max(4, round(w * 0.065))
        chin = max(7, round(inset * 1.25))
        base_h = max(6, round(inset * 0.7))
        size = (w + 2 * inset + 2 * overhang, h + inset + chin + base_h)
        pixels(*size)
        frame = Image.new("RGBA", size)
        d = ImageDraw.Draw(frame)
        d.rounded_rectangle(
            (overhang, 0, size[0] - overhang - 1, size[1] - base_h), radius=max(3, inset // 2), fill="#22272d"
        )
        frame.alpha_composite(src, (overhang + inset, inset))
        y = size[1] - base_h
        d.polygon(
            [(0, y), (size[0] - 1, y), (size[0] - overhang, y + base_h - 1), (overhang, y + base_h - 1)],
            fill="#aeb5bd",
        )
        d.line((size[0] * 0.43, y + 1, size[0] * 0.57, y + 1), fill="#6b747f", width=2)
        return frame
    # Window chrome keeps its controls readable even for a thumbnail-size screenshot.
    window_width = max(160, w)
    bar = max(30, min(76, round(window_width * 0.08)))
    edge = max(1, bar // 18)
    size = (window_width + edge * 2, h + bar + edge)
    pixels(*size)
    frame = Image.new("RGBA", size)
    d = ImageDraw.Draw(frame)
    bg = {"Browser": "#dce1e6", "macOS": "#e7e5e2", "Windows": "#f3f3f3"}[kind]
    d.rounded_rectangle(
        (0, 0, size[0] - 1, size[1] - 1),
        radius=6 if kind != "Windows" else 2,
        fill=bg,
        outline="#a7afb7",
        width=edge,
    )
    frame.alpha_composite(src, (edge + (window_width - w) // 2, bar))
    font = ImageFont.truetype(str(FONT / "DejaVuSans.ttf"), max(10, bar // 3))
    if kind in ("Browser", "macOS"):
        radius = max(3, bar // 8)
        for i, c in enumerate(("#fa675d", "#efc041", "#61bf63")):
            x = edge + radius * 2 + i * radius * 3.2
            y = bar / 2
            d.ellipse((x - radius, y - radius, x + radius, y + radius), fill=c)
        left = round(edge + radius * 11)
        if kind == "Browser":
            d.rounded_rectangle(
                (left, bar * 0.18, size[0] - 8, bar * 0.82), radius=max(3, bar // 4), fill="#ffffff"
            )
            title_text(d, (left + 6, bar / 2), title, font, "#49505a", size[0] - left - 18)
        else:
            title_text(d, (left + 4, bar / 2), title, font, "#393b3e", size[0] - left - 12)
    else:
        icon = bar * 0.16
        start = size[0] - bar * 1.8
        cy = bar / 2
        d.line((start - icon, cy + icon, start + icon, cy + icon), fill="#292b30", width=1)
        start += bar * 0.65
        d.rectangle((start - icon, cy - icon, start + icon, cy + icon), outline="#292b30", width=1)
        start += bar * 0.65
        d.line((start - icon, cy - icon, start + icon, cy + icon), fill="#292b30", width=1)
        d.line((start - icon, cy + icon, start + icon, cy - icon), fill="#292b30", width=1)
        title_text(d, (8, bar / 2), title, font, "#282b32", size[0] - bar * 2.2)
    return frame


def mockup(v, kind=None):
    src = image(v.file())
    if kind is None:
        src = annotate(src, v.text("annotations"))
        kind = v.text("frame")
    frame = framed(src, kind, v.text("title"))
    out = backdrop(
        frame,
        v.number("padding", 0, 1500, integer=True),
        colored(v.text("background")),
        v.number("shadow", 0, 150, integer=True),
    )
    return result(v, out, "mockup")


DECOR = [
    f("title", "Window title or address", default="Preview"),
    color("background", "Backdrop", "#d9e8e2"),
    number("padding", "Surrounding padding (px)", 32),
    number("shadow", "Shadow blur (px)", 12),
]
TOOLS = [
    Tool(
        "screenshot-studio",
        "Screenshot Studio",
        mockup,
        [SOURCE, choice("frame", "Frame", FRAMES), *DECOR, area("Annotations", "[]", "annotations")],
        "Render screenshot",
    ),
    Tool(
        "image-border",
        "Add Border & Frame",
        border,
        [
            SOURCE,
            number("border", "Border width (px)", 8),
            color("bordercolor", "Border color", "#ffffff"),
            number("radius", "Corner radius (px)", 0),
            number("padding", "Outer padding (px)", 24),
            color("background", "Background", "#d9e8e2"),
            number("shadow", "Shadow blur (px)", 8),
        ],
        "Apply frame",
    ),
    Tool(
        "rounded-corners",
        "Rounded Corners",
        lambda v: result(v, rounded(image(v.file()), v.number("radius", 0, 4000, integer=True)), "rounded"),
        [SOURCE, number("radius", "Corner radius (px)", 24)],
        "Round corners",
    ),
    Tool(
        "circle-crop",
        "Circle Crop",
        circle_crop,
        [
            SOURCE,
            number("x", "Horizontal crop position (%)", 50),
            number("y", "Vertical crop position (%)", 50),
        ],
        "Crop circle",
    ),
]
for slug, label, kind in [
    ("browser-mockup", "Browser Mockup", "Browser"),
    ("macos-window-frame", "macOS Window Frame", "macOS"),
    ("windows-window-frame", "Windows Window Frame", "Windows"),
    ("phone-mockup", "Phone Mockup", "Phone"),
    ("laptop-mockup", "Laptop Mockup", "Laptop"),
]:

    def render(v, kind=kind):
        return mockup(v, kind)

    controls = DECOR[1:] if kind in ("Phone", "Laptop") else DECOR
    TOOLS.append(Tool(slug, label, render, [SOURCE, *controls], "Create mockup"))
