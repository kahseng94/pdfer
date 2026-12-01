from io import BytesIO

from PIL import Image
import pytest
import zxingcpp

from pdfer.catalog.packs.utilities.daily_tools import TOOLS

qr = next(tool for tool in TOOLS if tool.slug == "qr-generator")


@pytest.mark.parametrize(("kind", "value", "expected"), [
    ("Link", "https://example.com/", "https://example.com/"),
    ("Text", "hello there", "hello there"),
    ("Email", "me@example.com", "mailto:me@example.com?body=A%20B"),
    ("SMS", "+1 604 555 0100", "sms:+16045550100?body=A%20B"),
    ("Phone", "+1 604 555 0100", "tel:+16045550100"),
    ("Location", "49.25,-123.1", "geo:49.25,-123.1"),
])
def test_general_qr_payload_and_round_style(kind, value, expected):
    args = {"kind": kind, "input": value, "message": "A B", "dots": "Round",
            "correction": "H", "border": "5", "scale": "8"}
    result = qr.run(qr.inputs(args))
    assert zxingcpp.read_barcode(Image.open(BytesIO(result.data))).text == expected


def test_styled_svg_contains_scalable_dots():
    result = qr.run(qr.inputs({"format":"SVG", "dots":"Round"}))
    assert b"<circle" in result.data and b"viewBox=" in result.data
