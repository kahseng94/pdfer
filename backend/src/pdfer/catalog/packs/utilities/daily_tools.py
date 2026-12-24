"""Descriptions for local calculators, random draws and general-purpose QR output."""

import math
from urllib.parse import quote, urlencode, urlsplit

from pdfer.developer.model import Tool, area, choice, field_spec as f

from ._common import number
from .codes import FORMAT, SCALE, qr, vcard, wifi

RATIOS = ["Custom", "1:1", "4:3", "3:2", "16:9", "16:10", "21:9", "9:16", "3:4", "2:3", "4:5", "5:4"]
COUNT = number("count", "Number of results", 5)


def make_qr(v):
    kind = v.text("kind")
    value = v.text("input").strip()
    message = v.text("message")
    if kind == "Wi-Fi":
        return wifi(v)
    if kind == "Contact":
        return vcard(v)
    if not value:
        raise ValueError("Enter a value to encode.")
    if kind == "Link":
        url = urlsplit(value)
        if url.scheme.lower() not in ("http", "https") or not url.hostname:
            raise ValueError("Enter an absolute http or https link.")
    elif kind == "Email":
        if "@" not in value or any(c.isspace() for c in value):
            raise ValueError("Enter an email address.")
        params = {k: t for k, t in (("subject", v.text("subject")), ("body", message)) if t}
        value = "mailto:" + quote(value, safe="@+") + ("?" + urlencode(params, quote_via=quote) if params else "")
    elif kind in ("Phone", "SMS"):
        import re
        if not re.fullmatch(r"[+0-9(). -]+", value) or not any(c.isdigit() for c in value):
            raise ValueError("Enter a telephone number with its country code.")
        value = ("tel:" if kind == "Phone" else "sms:") + re.sub(r"[(). -]", "", value)
        if kind == "SMS" and message:
            value += "?body=" + quote(message, safe="")
    elif kind == "Location":
        try:
            lat, lon = [float(part) for part in value.split(",")]
            if not (math.isfinite(lat) and math.isfinite(lon) and abs(lat) <= 90 and abs(lon) <= 180):
                raise ValueError
        except ValueError:
            raise ValueError("Enter latitude and longitude in degrees, separated by a comma.") from None
        value = f"geo:{lat:g},{lon:g}"
    return qr(value, v, "qr-code")


TOOLS = [
    Tool("aspect-ratio", "Aspect Ratio Calculator", None, [
        choice("preset", "Ratio preset", RATIOS), number("width", "Original width", 1920),
        number("height", "Original height", 1080), number("target", "Target dimension (pixels)", 1280),
        choice("axis", "Target dimension", ["Width", "Height"]),
    ], "Calculate dimensions", live=True),
    Tool("dpi-calculator", "DPI & Print Size", None, [
        choice("mode", "Convert", ["Pixels to print", "Print to pixels"]),
        number("width", "Width", 3000), number("height", "Height", 2400),
        number("dpi", "Print resolution (DPI)", 300), choice("unit", "Print units", ["in", "cm", "mm"]),
    ], "Calculate print size", live=True),
    Tool("world-clock", "World Clock", None, [], "Show clocks"),
    Tool("iso-8601-formatter", "ISO 8601 Formatter", None, [
        choice("type", "Input format", ["Date and time", "Unix seconds", "Unix milliseconds"]),
        f("input", "Date with time zone, or Unix timestamp", default="2026-01-01T00:00:00Z"),
    ], "Format date", live=True),
    Tool("random-number", "Random Number Generator", None, [
        f("min", "Minimum (inclusive)", default="1"), f("max", "Maximum (inclusive)", default="100"),
        COUNT, choice("unique", "Allow repeats", ["Yes", "No"]), choice("sort", "Order", ["As drawn", "Ascending", "Descending"]),
    ], "Generate numbers"),
    Tool("random-color", "Random Color Generator", None, [COUNT], "Generate swatches"),
    Tool("random-name", "Random Name Generator", None, [
        choice("mode", "Generate", ["Full names", "First names", "Last names", "Usernames"]), COUNT,
    ], "Generate names"),
    Tool("random-picker", "Random Picker", None, [
        area("Entries, one per line", "Alex\nJordan\nSam"), number("count", "Winners", 1),
        choice("mode", "Draw mode", ["Without replacement", "With replacement", "Shuffle all"]),
    ], "Draw"),
    Tool("dice-roller", "Dice Roller & Coin Flip", None, [
        choice("die", "Die or coin", ["d6", "d4", "d8", "d10", "d12", "d20", "d100", "Custom die", "Coin"]),
        number("sides", "Custom sides", 6), number("count", "Dice or coins", 2),
    ], "Roll or flip"),
    Tool("qr-generator", "QR Code Generator", make_qr, [
        choice("kind", "Content", ["Link", "Text", "Email", "Phone", "SMS", "Location", "Wi-Fi", "Contact"]),
        area("Link, text, address, phone number or latitude, longitude", "https://example.com/"),
        f("subject", "Email subject"), area("Email or SMS message", key="message"),
        f("ssid", "Wi-Fi network name"), choice("security", "Wi-Fi security", ["Open", "WPA / WPA2", "WPA3 (SAE)", "WEP"]),
        f("password", "Wi-Fi password", "password"), choice("hidden", "Hidden network", ["No", "Yes"]),
        f("first", "Contact given name"), f("last", "Contact family name"), f("phone", "Contact telephone"), f("email", "Contact email"),
        choice("correction", "Error correction", ["M", "L", "Q", "H"]), number("border", "Quiet zone (modules)", 4),
        choice("dots", "Dot style", ["Square", "Round"]), SCALE, FORMAT,
    ], "Generate QR code"),
]
