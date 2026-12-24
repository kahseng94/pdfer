"""SVG structure inspection and color palette tools."""

import colorsys
import io
from collections import Counter

import tinycss2
from lxml import etree
from PIL import Image, ImageDraw

from pdfer.catalog.vision import MODES, simulate
from pdfer.developer.model import Tool, area, choice, data_uri, field_spec as f, table, upload
from pdfer.developer.packs.graphics import colored, encoded, image, linear

from .backgrounds import hex_color, palette_input, png
from .css import mix


def swatches(colors, second=None):
    w = 60
    h = 42
    out = Image.new("RGB", (w * len(colors), h * (2 if second else 1)))
    d = ImageDraw.Draw(out)
    for row, palette in enumerate([colors, second] if second else [colors]):
        for i, color in enumerate(palette):
            d.rectangle((i * w, row * h, (i + 1) * w - 1, (row + 1) * h - 1), fill=color[:3])
    return data_uri("image/png", encoded(out))


def simulate_colors(v):
    vision = v.text("vision")
    if v.files:
        src = image(v.file())
        out = simulate(src, vision)
        if v.text("view") == "Original and simulation":
            # Keep all subject pixels while ensuring the contact sheet stays a practical output size.
            from pdfer.developer.packs.graphics import pixels

            pixels(src.width * 2, src.height)
            pair = Image.new("RGBA", (src.width * 2, src.height))
            pair.paste(src, (0, 0))
            pair.paste(out, (src.width, 0))
            out = pair
        return png(out, "color-vision-preview")
    colors = palette_input(v.text("colors"))
    row = Image.new("RGB", (len(colors), 1))
    row.putdata(colors)
    transformed = list(simulate(row, vision).convert("RGB").get_flattened_data())
    return {
        **table(["Input", "Simulation"], [(hex_color(a), hex_color(b)) for a, b in zip(colors, transformed)]),
        "image": swatches(colors, transformed),
    }


def palette(v):
    rgb = colored(v.text("base"))[:3]
    mode = v.text("harmony")
    h, l, s = colorsys.rgb_to_hls(*(c / 255 for c in rgb))
    offsets = {
        "Complementary": [0, 180],
        "Analogous": [-30, 0, 30],
        "Triadic": [0, 120, 240],
        "Split complementary": [0, 150, 210],
        "Tetradic": [0, 90, 180, 270],
    }
    count = v.number("count", 2, 16, integer=True)
    if mode in offsets:
        colors = [
            tuple(round(c * 255) for c in colorsys.hls_to_rgb((h + angle / 360) % 1, l, s))
            for angle in offsets[mode]
        ]
    elif mode in ("Tints", "Shades"):
        end = (255, 255, 255) if mode == "Tints" else (0, 0, 0)
        colors = [mix(rgb, end, i / (count - 1)) for i in range(count)]
    else:
        colors = []
        for i in range(count):
            t = i / (count - 1)
            colors.append(
                mix(rgb, (255, 255, 255), (0.5 - t) * 1.85)
                if t <= 0.5
                else mix(rgb, (0, 0, 0), (t - 0.5) * 1.85)
            )
    rows = []
    tokens = []
    for i, c in enumerate(colors, 1):
        lum = sum(k * linear(channel / 255) for k, channel in zip((0.2126, 0.7152, 0.0722), c))
        foreground = "#000000" if (lum + 0.05) / 0.05 >= 1.05 / (lum + 0.05) else "#ffffff"
        rows.append([i, hex_color(c), foreground])
        tokens.append(f"  --palette-{i}: {hex_color(c)};")
    return {
        **table(["Swatch", "HEX", "Text color"], rows),
        "image": swatches(colors),
        "text": ":root {\n" + "\n".join(tokens) + "\n}",
    }


def reference_type(value):
    text = value.strip()
    if not text or text.startswith("#"):
        return None
    if text.lower().startswith("data:"):
        return "Embedded data reference"
    if text.partition(":")[0].lower() in {"javascript", "vbscript"}:
        return "Executable URL"
    return "External reference"


def style_issues(css):
    tokens = tinycss2.parse_component_value_list(css, skip_comments=True)
    stack = list(tokens)
    while stack:
        token = stack.pop()
        if token.type == "at-keyword" and token.lower_value == "import":
            yield "CSS import"
        if token.type == "url":
            issue = reference_type(token.value)
            if issue:
                yield issue
        elif token.type == "function":
            if token.lower_name == "url":
                val = tinycss2.serialize(token.arguments).strip().strip("'\"")
                issue = reference_type(val)
                if issue:
                    yield issue
            else:
                stack.extend(token.arguments)
        elif hasattr(token, "content"):
            stack.extend(token.content)


def svg_report(v):
    raw = v.file().content if v.files else v.text().encode()
    if len(raw) > 8 * 1024 * 1024:
        raise ValueError("Inspect an SVG of 8 MiB or less.")
    try:
        doc = etree.parse(
            io.BytesIO(raw),
            etree.XMLParser(resolve_entities=False, no_network=True, load_dtd=False, huge_tree=False),
        )
    except (etree.XMLSyntaxError, OSError) as exc:
        raise ValueError(f"Invalid SVG XML: {exc}") from None
    root = doc.getroot()
    if etree.QName(root).localname != "svg" or etree.QName(root).namespace not in (
        None,
        "http://www.w3.org/2000/svg",
    ):
        raise ValueError("The document root must be SVG.")
    counts = Counter()
    issues = Counter()
    if doc.docinfo.doctype:
        issues["Document type declaration"] += 1
    issues["Stylesheet processing instruction"] += len(
        doc.xpath('//processing-instruction("xml-stylesheet")')
    )
    for item in root.iter():
        if not isinstance(item.tag, str):
            continue
        name = etree.QName(item).localname
        counts[name] += 1
        if name in {"script", "foreignObject"}:
            issues[name + " element"] += 1
        if name in {"animate", "set", "animateMotion", "animateTransform"}:
            issues["Animation"] += 1
        if name == "style" and item.text:
            issues.update(style_issues(item.text))
        for k, value in item.attrib.items():
            prop = etree.QName(k).localname.lower()
            if prop.startswith("on"):
                issues["Event attribute"] += 1
            elif prop in ("href", "src", "base"):
                issue = reference_type(value)
                if issue:
                    issues[issue] += 1
            elif prop == "style" or "url(" in value.lower():
                issues.update(style_issues(value))
    notes = {key: n for key, n in sorted(issues.items()) if n}
    return {
        "text": "\n".join(
            [
                f"Width: {root.get('width', 'unspecified')}",
                f"Height: {root.get('height', 'unspecified')}",
                f"viewBox: {root.get('viewBox', 'unspecified')}",
                f"Elements: {sum(counts.values())}",
                "Safety scan: "
                + (", ".join(f"{key} ({n})" for key, n in notes.items()) or "No flagged constructs found"),
            ]
        ),
        **table(["Element", "Count"], sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))),
    }


TOOLS = [
    Tool(
        "color-blindness-simulator",
        "Color Blindness Simulator",
        simulate_colors,
        [
            upload("Optional image", accept="image/*"),
            area("Palette colors (used without an image)", "#dc4747\n#42a366\n#478bcc", "colors"),
            choice("vision", "Simulation", MODES),
            choice("view", "Image output", ["Simulation", "Original and simulation"]),
        ],
        "Simulate colors",
    ),
    Tool(
        "palette-generator",
        "Palette Generator",
        palette,
        [
            f("base", "Base color", "color", "#3b8074"),
            choice(
                "harmony",
                "Palette",
                [
                    "Complementary",
                    "Analogous",
                    "Triadic",
                    "Split complementary",
                    "Tetradic",
                    "Tints",
                    "Shades",
                    "Full scale",
                ],
            ),
            f("count", "Swatches for tints, shades or scale", "number", 7),
        ],
        "Generate palette",
        live=True,
    ),
    Tool("font-pairing", "Font Pairing", None, [], "Preview font pairing"),
    Tool("font-inspector", "Font Preview", None, [], "Preview font"),
    Tool(
        "svg-inspector",
        "SVG Inspector",
        svg_report,
        [
            upload("Optional SVG file", accept=".svg,image/svg+xml"),
            area(
                "SVG markup",
                '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50" width="100" height="50"><rect width="100" height="50" fill="#3b8074"/></svg>',
            ),
        ],
        "Inspect SVG",
        "The report reads XML structure without rendering uploaded SVG.",
    ),
]
