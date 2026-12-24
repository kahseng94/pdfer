"""Generate interoperable Wi-Fi, contact and retail codes; decode local QR images."""

from io import BytesIO

import qrcode
import zxingcpp as zx
from PIL import Image, ImageDraw, ImageOps, UnidentifiedImageError
from qrcode.exceptions import DataOverflowError
from qrcode.image.svg import SvgPathImage

from pdfer.developer.model import Download, Tool, choice, field_spec as f, table, upload

from ._common import number

FORMAT = choice("format", "Image format", ["PNG", "SVG"])
SCALE = number("scale", "Module size (pixels)", 4)


def picture(image):
    out = BytesIO()
    image.save(out, format="PNG")
    return out.getvalue()


def qr(payload, v, name):
    if len(payload.encode()) > 2400:
        raise ValueError("Use a shorter payload for a scannable QR code.")
    code = qrcode.QRCode(
        error_correction=getattr(qrcode.constants, "ERROR_CORRECT_" + (v.text("correction") or "M")),
        box_size=v.number("scale", 2, 16, integer=True),
        border=v.number("border", 0, 16, integer=True) if v.text("border") else 4,
    )
    code.add_data(payload)
    try:
        code.make(fit=True)
    except DataOverflowError:
        raise ValueError("The payload exceeds the QR capacity at this correction level.") from None
    if v.text("dots") == "Round":
        return rounded_qr(code, name, v.text("format"))
    if v.text("format") == "SVG":
        out = BytesIO()
        code.make_image(image_factory=SvgPathImage).save(out)
        return Download(name + ".svg", out.getvalue(), "image/svg+xml")
    return Download(
        name + ".png",
        picture(code.make_image(fill_color="black", back_color="white").get_image()),
        "image/png",
    )


def rounded_qr(code, name, image_format):
    matrix = code.modules
    n = len(matrix)
    size = n + code.border * 2
    scale = code.box_size
    raster = Image.new("RGB", (size * scale, size * scale), "white") if image_format == "PNG" else None
    draw = ImageDraw.Draw(raster) if raster else None
    shapes = []
    centers = qrcode.util.pattern_position(code.version)
    for y, row in enumerate(matrix):
        for x, dark in enumerate(row):
            if not dark:
                continue
            finder = (x < 8 and (y < 8 or y >= n - 8)) or (x >= n - 8 and y < 8)
            alignment = any(abs(x - a) <= 2 for a in centers) and any(abs(y - b) <= 2 for b in centers)
            square = finder or alignment or x == 6 or y == 6
            xx, yy = x + code.border, y + code.border
            if draw:
                bounds = (xx * scale, yy * scale, (xx + 1) * scale - 1, (yy + 1) * scale - 1)
                (draw.rectangle if square else draw.ellipse)(bounds, fill="black")
            elif square:
                shapes.append(f'<rect x="{xx}" y="{yy}" width="1" height="1"/>')
            else:
                shapes.append(f'<circle cx="{xx + .5}" cy="{yy + .5}" r=".5"/>')
    if raster:
        return Download(name + ".png", picture(raster), "image/png")
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" '
           f'width="{size*scale}" height="{size*scale}"><rect width="100%" height="100%" fill="white"/>'
           + "".join(shapes) + "</svg>")
    return Download(name + ".svg", svg.encode(), "image/svg+xml")


def wifi_escape(value):
    if any(ord(c) < 32 for c in value):
        raise ValueError("Network name and password must be single-line text.")
    return "".join("\\" + c if c in '\\;,:"' else c for c in value)


def wifi(v):
    name = v.text("ssid")
    if not name or len(name.encode()) > 32:
        raise ValueError("Use a Wi-Fi network name between 1 and 32 UTF-8 bytes.")
    security = {"WPA / WPA2": "WPA", "WPA3 (SAE)": "SAE", "WEP": "WEP", "Open": "nopass"}[v.text("security")]
    secret = v.text("password")
    if security != "nopass" and not secret:
        raise ValueError("Enter the network password or choose Open.")
    spec = f"WIFI:T:{security};S:{wifi_escape(name)};"
    if security != "nopass":
        spec += "P:" + wifi_escape(secret) + ";"
    if v.text("hidden") == "Yes":
        spec += "H:true;"
    return qr(spec + ";", v, "wifi")


def vcard_value(value):
    return (
        value.replace("\\", "\\\\")
        .replace("\r\n", "\n")
        .replace("\r", "\n")
        .replace("\n", "\\n")
        .replace(";", "\\;")
        .replace(",", "\\,")
    )


def vcard(v):
    first, last = v.text("first").strip(), v.text("last").strip()
    if not first and not last:
        raise ValueError("Enter a given name or family name.")
    lines = [
        "BEGIN:VCARD",
        "VERSION:3.0",
        f"N:{vcard_value(last)};{vcard_value(first)};;;",
        "FN:" + vcard_value(" ".join(x for x in (first, last) if x)),
    ]
    for key, field in [
        ("org", "ORG"),
        ("title", "TITLE"),
        ("phone", "TEL;TYPE=CELL"),
        ("email", "EMAIL;TYPE=INTERNET"),
        ("url", "URL"),
    ]:
        if v.text(key).strip():
            lines.append(field + ":" + vcard_value(v.text(key).strip()))
    if v.text("address").strip():
        lines.append("ADR:;;" + vcard_value(v.text("address").strip()) + ";;;;")
    lines.append("END:VCARD")
    return qr("\r\n".join(lines) + "\r\n", v, "contact")


def scan(v):
    file = v.file()
    try:
        with Image.open(BytesIO(file.content)) as source:
            if source.width * source.height > 40_000_000:
                raise ValueError("Scan an image of at most 40 megapixels.")
            canvas = ImageOps.exif_transpose(source).convert("RGBA")
            background = Image.new("RGB", canvas.size, "white")
            background.paste(canvas, mask=canvas.getchannel("A"))
            codes = zx.read_barcodes(
                background, formats=zx.BarcodeFormat.QRCode, try_rotate=True, try_invert=True
            )
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise ValueError("Choose a readable QR image.") from exc
    if not codes:
        return {"text": "No QR code found."}
    return {
        "text": "\n".join(c.text for c in codes),
        **table(
            ["Code", "Payload", "Raw bytes (hex)"],
            [(i, c.text, c.bytes.hex()) for i, c in enumerate(codes, 1)],
        ),
    }


def gtin(code, length):
    if not code.isascii() or not code.isdigit() or len(code) not in (length - 1, length):
        raise ValueError(f"Enter {length - 1} digits, or {length} with the check digit.")
    body = code[: length - 1]
    check = (-sum(int(c) * (3 if i % 2 == 0 else 1) for i, c in enumerate(reversed(body)))) % 10
    calculated = body + str(check)
    if len(code) == length and code != calculated:
        raise ValueError(f"Invalid check digit. The expected digit is {check}.")
    return calculated


BARCODES = {
    "Code 128": zx.BarcodeFormat.Code128,
    "Code 39": zx.BarcodeFormat.Code39,
    "EAN-13": zx.BarcodeFormat.EAN13,
    "EAN-8": zx.BarcodeFormat.EAN8,
    "UPC-A": zx.BarcodeFormat.UPCA,
}


def barcode(v, kind=None):
    kind = kind or v.text("kind")
    value = v.text().strip()
    if not 1 <= len(value) <= 120:
        raise ValueError("Enter 1–120 barcode characters.")
    if kind in ("EAN-13", "EAN-8", "UPC-A"):
        value = gtin(value, {"EAN-13": 13, "EAN-8": 8, "UPC-A": 12}[kind])
    if kind == "Code 39" and any(c not in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-. $/+%" for c in value):
        raise ValueError("Code 39 uses uppercase letters, digits, spaces and - . $ / + %.")
    if kind == "Code 128" and any(ord(c) > 127 for c in value):
        raise ValueError("Use ASCII characters for Code 128.")
    try:
        code = zx.create_barcode(value, BARCODES[kind])
    except (ValueError, RuntimeError) as exc:
        raise ValueError("The value cannot be encoded with the selected barcode format.") from exc
    scale = v.number("scale", 1, 12, integer=True)
    label = v.text("label") == "Show"
    filename = kind.lower().replace(" ", "-")
    if v.text("format") == "SVG":
        return Download(
            filename + ".svg", zx.write_barcode_to_svg(code, scale, label, True).encode(), "image/svg+xml"
        )
    image = Image.fromarray(zx.write_barcode_to_image(code, scale, label, True))
    return Download(filename + ".png", picture(image), "image/png")


BAR_OPTIONS = [SCALE, choice("label", "Readable label", ["Show", "Hide"]), FORMAT]
TOOLS = [
    Tool(
        "wifi-qr",
        "Wi-Fi QR Code",
        wifi,
        [
            f("ssid", "Network name", default="Guest network"),
            choice("security", "Network security", ["Open", "WPA / WPA2", "WPA3 (SAE)", "WEP"]),
            f("password", "Wi-Fi password", "password"),
            choice("hidden", "Hidden network", ["No", "Yes"]),
            SCALE,
            FORMAT,
        ],
        "Create Wi-Fi QR",
    ),
    Tool(
        "vcard-qr",
        "Contact QR Code (vCard)",
        vcard,
        [
            f("first", "Given name", default="Alex"),
            f("last", "Family name", default="Park"),
            f("org", "Organization"),
            f("title", "Job title"),
            f("phone", "Phone"),
            f("email", "Email"),
            f("url", "Website"),
            f("address", "Street address"),
            SCALE,
            FORMAT,
        ],
        "Create contact QR",
    ),
    Tool("qr-scanner", "QR Code Scanner", scan, [upload("QR image", accept="image/*")], "Read QR code"),
    Tool(
        "barcode-generator",
        "Barcode Generator",
        barcode,
        [
            choice("kind", "Barcode format", list(BARCODES)),
            f("input", "Value", default="ITEM-123"),
            *BAR_OPTIONS,
        ],
        "Create barcode",
    ),
    Tool(
        "ean-barcode",
        "EAN-13 Barcode",
        lambda v: barcode(v, "EAN-13"),
        [f("input", "12 digits or full EAN-13", default="400638133393"), *BAR_OPTIONS],
        "Create EAN-13 barcode",
    ),
    Tool(
        "upc-barcode",
        "UPC-A Barcode",
        lambda v: barcode(v, "UPC-A"),
        [f("input", "11 digits or full UPC-A", default="03600029145"), *BAR_OPTIONS],
        "Create UPC-A barcode",
    ),
]
