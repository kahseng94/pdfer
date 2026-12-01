"""Sanitize static SVG for viewing and export, retaining vector geometry and local paint references."""

import base64
import binascii
import math
import re
from collections import Counter

import tinycss2
from lxml import etree

from pdfer.developer.model import Tool, area, choice, field_spec as field, upload
from .inspect import style_issues


SVG = "http://www.w3.org/2000/svg"
XLINK = "http://www.w3.org/1999/xlink"
XML = "http://www.w3.org/XML/1998/namespace"
EDITOR = {"http://www.inkscape.org/namespaces/inkscape", "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"}
ELEMENTS = set(
    """svg g defs symbol use switch path rect circle ellipse line polyline polygon text tspan textPath
    image title desc metadata style linearGradient radialGradient stop clipPath mask pattern marker filter
    feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting
    feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur
    feImage feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight
    feTile feTurbulence""".split()
)
STYLES = set(
    """alignment-baseline baseline-shift clip-path clip-rule color color-interpolation color-interpolation-filters
    color-rendering direction display dominant-baseline fill fill-opacity fill-rule filter flood-color flood-opacity
    font-family font-size font-stretch font-style font-variant font-weight image-rendering isolation letter-spacing
    lighting-color marker-end marker-mid marker-start mask mix-blend-mode opacity overflow paint-order
    shape-rendering stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset stroke-linecap
    stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering
    transform transform-origin unicode-bidi vector-effect visibility white-space word-spacing writing-mode""".split()
)
ATTRS = (
    set(
        """id class x y x1 x2 y1 y2 dx dy cx cy r rx ry fx fy fr width height viewBox preserveAspectRatio
    d points pathLength gradientUnits gradientTransform spreadMethod offset patternUnits patternContentUnits
    patternTransform markerUnits markerWidth markerHeight refX refY orient maskUnits maskContentUnits clipPathUnits
    filterUnits primitiveUnits in in2 result mode type values tableValues slope intercept amplitude exponent
    operator k1 k2 k3 k4 order kernelMatrix divisor bias targetX targetY edgeMode kernelUnitLength
    preserveAlpha surfaceScale diffuseConstant specularConstant specularExponent scale xChannelSelector
    yChannelSelector azimuth elevation limitingConeAngle pointsAtX pointsAtY pointsAtZ z stdDeviation radius
    baseFrequency numOctaves seed stitchTiles lengthAdjust textLength rotate startOffset method spacing
    crossOrigin systemLanguage version""".split()
    )
    | STYLES
)
NUMBER = re.compile(r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?")
PARAMS = {"M": 2, "L": 2, "T": 2, "H": 1, "V": 1, "C": 6, "S": 4, "Q": 4, "A": 7, "Z": 0}
LOCAL = re.compile(r"#[^\s()'\x22<>]+")
SAMPLE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><circle cx="80" cy="50" r="40" fill="#34766b"/></svg>'


def path_precision(path, digits):
    tokens = []
    i = position = 0
    command = ""
    while i < len(path):
        c = path[i]
        if c.isspace() or c == ",":
            i += 1
            continue
        if c.upper() in PARAMS:
            command = c.upper()
            tokens.append(c)
            position = 0
            i += 1
            continue
        if not command or command == "Z":
            return path
        if command == "A" and position in (3, 4):
            if c not in "01":
                return path
            token = c
        else:
            match = NUMBER.match(path, i)
            if not match:
                return path
            token = match[0]
        i += len(token)
        position = (position + 1) % PARAMS[command]
        if "." in token or "e" in token.lower():
            value = float(token)
            if not math.isfinite(value):
                return path
            token = f"{value:.{digits}f}"
            if "." in token:
                token = token.rstrip("0").rstrip(".")
            if token == "-0":
                token = "0"
        tokens.append(token)
    return re.sub(r"\s*([a-zA-Z])\s*", r"\1", " ".join(tokens))


def css_declarations(value):
    clean = []
    for decl in tinycss2.parse_declaration_list(value, skip_comments=True, skip_whitespace=True):
        if decl.type != "declaration" or decl.lower_name not in STYLES:
            continue
        text = tinycss2.serialize(decl.value).strip()
        if any(style_issues(text)):
            continue
        clean.append(decl.lower_name + ":" + text + ("!important" if decl.important else ""))
    return ";".join(clean)


def stylesheet(value):
    rules = []
    for rule in tinycss2.parse_stylesheet(value, skip_comments=True, skip_whitespace=True):
        if rule.type == "qualified-rule":
            declarations = css_declarations(rule.content)
            if declarations:
                rules.append(tinycss2.serialize(rule.prelude).strip() + "{" + declarations + "}")
    return "".join(rules)


def safe_reference(name, value):
    if LOCAL.fullmatch(value):
        return True
    if name != "image":
        return False
    match = re.fullmatch(r"data:image/(?:png|jpeg|gif|webp|avif);base64,([A-Za-z0-9+/=\s]+)", value, re.I)
    if not match:
        return False
    try:
        data = base64.b64decode(re.sub(r"\s+", "", match[1]), validate=True)
    except (ValueError, binascii.Error):
        return False
    return (
        data.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF87a", b"GIF89a"))
        or data[:4] == b"RIFF"
        and data[8:12] == b"WEBP"
        or data[4:12] in (b"ftypavif", b"ftypavis")
    )


def dimension(raw):
    match = re.fullmatch(r"(\d+(?:\.\d*)?|\.\d+)(px|pt|pc|in|cm|mm|Q)?", (raw or "").strip(), re.I)
    if not match:
        return 0
    units = {"px": 1, "pt": 96 / 72, "pc": 16, "in": 96, "cm": 96 / 2.54, "mm": 96 / 25.4, "q": 96 / 101.6}
    return float(match[1]) * units[(match[2] or "px").lower()]


def process(v):
    raw = v.file().content if v.files else v.text().encode()
    if len(raw) > 8 * 1024 * 1024:
        raise ValueError("Use an SVG of 8 MiB or less.")
    try:
        parsed = etree.fromstring(
            raw, etree.XMLParser(resolve_entities=False, load_dtd=False, no_network=True)
        )
    except etree.XMLSyntaxError as exc:
        raise ValueError(f"Invalid SVG XML: {exc}") from None
    if etree.QName(parsed).localname != "svg" or etree.QName(parsed).namespace not in (None, SVG):
        raise ValueError("The root element must be SVG.")
    if parsed.getroottree().docinfo.doctype:
        raise ValueError("Remove the document type declaration before viewing the SVG.")
    budget = 0
    removed = Counter()
    counts = Counter()
    precision = (
        v.number("precision", 0, 12, integer=True) if v.text("round") == "Round path coordinates" else None
    )

    def copy(node, parent=None):
        nonlocal budget
        budget += 1
        if budget > 100000:
            raise ValueError("Use at most 100,000 SVG elements.")
        if not isinstance(node.tag, str):
            if isinstance(node, etree._Comment) and v.text("comments") == "Keep" and parent is not None:
                result = etree.Comment(node.text or "")
                parent.append(result)
                return result
            return None
        q = etree.QName(node)
        name = q.localname
        if (
            q.namespace not in (None, SVG)
            or name not in ELEMENTS
            or (name == "metadata" and v.text("metadata") == "Remove")
            or (name in ("title", "desc") and v.text("titles") == "Remove")
        ):
            removed[name] += 1
            return None
        target = (
            etree.Element("{" + SVG + "}svg", nsmap={None: SVG})
            if parent is None
            else etree.SubElement(parent, "{" + SVG + "}" + name)
        )
        for key, value in node.attrib.items():
            attr = etree.QName(key)
            if (
                attr.localname == "href"
                and attr.namespace in (None, XLINK)
                and safe_reference(name, value.strip())
            ):
                target.set(key, value.strip())
            elif attr.namespace == XML and attr.localname in ("lang", "space"):
                target.set(key, value)
            elif attr.namespace in EDITOR and v.text("metadata") == "Keep":
                target.set(key, value)
            elif attr.namespace is None and key == "style":
                safe = css_declarations(value)
                if safe:
                    target.set(key, safe)
            elif attr.namespace is None and key in ATTRS and not any(style_issues(value)):
                target.set(
                    key, path_precision(value, precision) if key == "d" and precision is not None else value
                )
            else:
                removed["attributes"] += 1
        target.text = stylesheet(node.text or "") if name == "style" else node.text
        for child in node:
            new = copy(child, target)
            if child.tail:
                if new is not None:
                    new.tail = child.tail
                elif len(target):
                    target[-1].tail = (target[-1].tail or "") + child.tail
                else:
                    target.text = (target.text or "") + child.tail
        if (
            name == "g"
            and not len(target)
            and not (target.text or "").strip()
            and v.text("groups") == "Remove empty groups"
            and parent is not None
        ):
            parent.remove(target)
            removed["empty groups"] += 1
            return None
        # Whitespace inside a text element can be visible across adjacent tspans.
        if v.text("whitespace") == "Minify" and name not in (
            "text",
            "tspan",
            "textPath",
            "desc",
            "title",
            "style",
        ):
            if not (target.text or "").strip():
                target.text = None
            for child in target:
                if not (child.tail or "").strip():
                    child.tail = None
        counts[name] += 1
        return target

    root = copy(parsed)
    box = [float(x) for x in NUMBER.findall(root.get("viewBox", ""))]
    valid_box = len(box) == 4 and all(math.isfinite(x) for x in box) and box[2] > 0 and box[3] > 0
    w, h = dimension(root.get("width")), dimension(root.get("height"))
    if not w:
        w = (h * box[2] / box[3] if h else box[2]) if valid_box else 300
    if not h:
        h = w * box[3] / box[2] if valid_box else 150
    if not math.isfinite(w + h) or min(w, h) <= 0:
        raise ValueError("The SVG has invalid dimensions.")
    text = etree.tostring(root, encoding="unicode")
    return {
        "text": text,
        "width": w,
        "height": h,
        "viewBox": root.get("viewBox", ""),
        "elements": dict(counts),
        "removed": dict(removed),
        "before": len(raw),
        "after": len(text.encode()),
    }


def form(optimizer=False):
    return [
        upload("SVG file", accept=".svg,image/svg+xml"),
        area("SVG source", SAMPLE),
        choice("metadata", "Editor metadata", ["Remove", "Keep"]),
        choice("groups", "Groups", ["Remove empty groups", "Keep"]),
        choice("comments", "Comments", ["Remove", "Keep"]),
        choice("titles", "Title and description", ["Keep", "Remove"]),
        choice("whitespace", "Whitespace", ["Minify", "Keep"]),
        choice(
            "round",
            "Path coordinates",
            ["Keep exact", "Round path coordinates"],
            "Round path coordinates" if optimizer else "Keep exact",
        ),
        field("precision", "Path decimal places", "number", 3),
    ]


TOOLS = [
    Tool(slug, name, process, form(slug == "svg-optimizer"), "Process SVG")
    for slug, name in [
        ("svg-to-png", "SVG to PNG"),
        ("svg-tools", "SVG Viewer"),
        ("svg-optimizer", "SVG Optimizer"),
    ]
]
