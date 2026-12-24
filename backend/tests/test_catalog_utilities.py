from decimal import Decimal
from io import BytesIO

import pytest
import qrcode
import zxingcpp as zx
from fastapi.testclient import TestClient
from PIL import Image

from pdfer.api import app
from pdfer.catalog.packs import utilities
from pdfer.catalog.packs.utilities.calendar_tools import duration
from pdfer.catalog.packs.utilities.codes import gtin
from pdfer.catalog.packs.utilities.mathematics import calculate
from pdfer.catalog.packs.utilities.units import convert
from pdfer.developer.model import FileInput

EXPECTED = "add-days age-calculator amount-in-words area-converter average-calculator barcode-generator bmi-calculator bytes-converter cagr-calculator calorie-calculator compound-interest countdown-timer date-difference discount-calculator duration-calculator ean-barcode electricity-cost-calculator emi-calculator exponent-calculator factorial-calculator fraction-calculator fuel-cost-calculator gcd-lcm inflation-calculator length-converter loan-calculator logarithm-calculator modulo-calculator mortgage-calculator number-to-words pace-calculator percentage-calculator percentage-change pomodoro-timer prime-checker proportion-calculator qr-scanner quadratic-solver ratio-calculator relative-time resolution-calculator roman-numerals rule-of-72 savings-goal scientific-calculator simple-interest sip-calculator speed-converter split-bill stopwatch temperature-converter time-calculator timer tip-calculator unit-converter unit-price upc-barcode vat-calculator vcard-qr volume-converter week-number weight-converter weighted-average wifi-qr working-days".split()
EXPECTED = sorted(EXPECTED + "aspect-ratio dpi-calculator qr-generator world-clock iso-8601-formatter random-number random-color random-name random-picker dice-roller".split())
BY_ID = {tool.slug: tool for tool in utilities.TOOLS}


def run(slug, **values):
    tool = BY_ID[slug]
    return tool.run(tool.inputs({key: str(value) for key, value in values.items()}))


def rows(slug, **values):
    return dict(run(slug, **values)["rows"])


def test_registration():
    result = TestClient(app).get("/api/catalog/tools").json()
    assert sorted(t["id"] for t in result if t["group"] == "Utilities") == EXPECTED
    assert len(BY_ID) == 75


@pytest.mark.parametrize("slug", EXPECTED)
def test_normal_route(slug):
    tool = BY_ID[slug]
    client = TestClient(app)
    uploaded = []
    if slug == "qr-scanner":
        png = BytesIO()
        qrcode.make("sample text").save(png, "PNG")
        uploaded = [("files", ("code.png", png.getvalue(), "image/png"))]
    response = client.post("/api/catalog/" + slug, data={"values": "{}"}, files=uploaded)
    if tool.run is None:
        assert response.status_code == 400 and "workspace" in response.json()["detail"]
    else:
        assert response.status_code == 200, response.text[:250] if not response.is_success else ""
        assert response.headers["cache-control"] == "no-store"
        if "content-disposition" in response.headers:
            with Image.open(BytesIO(response.content)) as image:
                image.verify()
        else:
            output = response.json()
            assert "text" in output or output["rows"]


@pytest.mark.parametrize(
    ("val", "u", "to", "expected"),
    [
        ("32", "°F", "°C", "0"),
        ("-40", "°C", "°F", "-40"),
        ("1", "US gal", "L", "3.785411784"),
        ("1", "MiB", "B", "1048576"),
        ("1", "mi", "ft", "5280"),
        ("1", "atm", "Pa", "101325"),
    ],
)
def test_units(val, u, to, expected):
    assert abs(convert(Decimal(val), u, to) - Decimal(expected)) < Decimal("1e-15")
    with pytest.raises(ValueError):
        convert(Decimal(1), "kg", "km")
    with pytest.raises(ValueError):
        convert(Decimal(-1), "K", "°C")


def test_financial_calculators():
    assert rows("discount-calculator", price=100, discounts="20,10") == {
        "Final price": "72.00",
        "You save": "28.00",
        "Effective discount": "28%",
    }
    assert rows("vat-calculator", mode="Remove included tax", amount=120, rate=20)["Before tax"] == "100.00"
    assert run("split-bill", bill=100, tip=0, people=3)["rows"] == [[2, "33.33"], [1, "33.34"]]
    assert rows("simple-interest", principal=1000, rate=5, years=3)["Total"] == "1150.00"
    assert run("compound-interest", principal=1000, deposit=0, frequency="Annually", rate=10, years=2)[
        "rows"
    ][-1] == [2, "1000.00", "210.00", "1210.00"]
    assert run("sip-calculator", deposit=100, rate=0, years=1)["rows"][-1] == [
        1,
        "1200.00",
        "0.00",
        "1200.00",
    ]
    assert rows("savings-goal", principal=0, target=1200, rate=0, deposit=100)["Months"] == 12
    assert rows("savings-goal", principal=1000, target=1100, rate=12, deposit=0)["Months"] == 10
    assert run("loan-calculator", principal=1200, rate=0, months=12, extra=0)["rows"][-1] == [
        12,
        "100.00",
        "100.00",
        "0.00",
        "0.00",
    ]
    assert len(run("emi-calculator", principal=1200, rate=0, months=12, extra=100)["rows"]) == 6
    assert (
        "including tax, insurance and fees 115.00"
        in run("mortgage-calculator", price=2400, down=1200, rate=0, years=1, tax=120, insurance=60, fees=0)[
            "text"
        ]
    )
    with pytest.raises(ValueError):
        run("savings-goal", principal=0, target=1000, rate=0, deposit=0)


def test_amortization_reconciles_each_displayed_cent():
    schedule = run("loan-calculator", principal=1000, rate=0, months=3)["rows"]
    assert [row[1] for row in schedule] == ["333.33", "333.33", "333.34"]
    schedule = run("loan-calculator", principal=1234.56, rate=7.75, months=19)["rows"]
    assert sum(Decimal(row[2]) for row in schedule) == Decimal("1234.56")
    assert all(Decimal(row[1]) == Decimal(row[2]) + Decimal(row[3]) for row in schedule)
    assert schedule[-1][-1] == "0.00"


def test_math_boundary_cases():
    assert run("percentage-calculator", a=20, b=80) == "16"
    assert rows("proportion-calculator", a="", b=4, c=9, d=12)["A"] == "3"
    assert rows("ratio-calculator", a="1/3", b="1/2")["Simplified ratio"] == "2:3"
    assert rows("weighted-average", input="2,8", weights="1,3")["Weighted average"] == "6.5"
    assert rows("prime-checker", n=84)["Prime factors"] == "2 × 2 × 3 × 7"
    assert rows("prime-checker", n=2)["Next prime"] == "3"
    assert rows("gcd-lcm", input="0,-4,6") == {"Greatest common divisor": "2", "Least common multiple": "0"}
    assert len(run("factorial-calculator", n=5000)) == 16326
    assert rows("modulo-calculator", a=-17, b=5)["Remainder after truncation"] == "-2"
    assert rows("quadratic-solver", a=1, b=0, c=1)["Root 1"] == "0 + 1i"
    assert rows("fraction-calculator", a="1/2", b="0.25")["Simplest form"] == "3/4"
    assert calculate("sqrt(81) + sin(30)", "Degrees") == pytest.approx(9.5)
    assert calculate("3! + 2^3 + ans", "Radians", 2) == 16
    for invalid in ("1 / 0", "x.y", "2 ** 999999", "."):
        with pytest.raises(ValueError):
            calculate(invalid, "Degrees")


def test_words_and_dates():
    for n, roman in [(4, "IV"), (49, "XLIX"), (1994, "MCMXCIV"), (3999, "MMMCMXCIX")]:
        assert run("roman-numerals", input=n) == roman and run("roman-numerals", input=roman) == str(n)
    with pytest.raises(ValueError):
        run("roman-numerals", input="IIII")
    assert run("number-to-words", input="-1002.05") == "minus one thousand two point zero five"
    assert (
        run("amount-in-words", input="1.995", currency="USD", style="Words") == "two dollars and zero cents"
    )
    assert run("amount-in-words", input="1.01", currency="GBP", style="Words") == "one pound and one penny"
    assert rows("week-number", date="2021-01-01")["ISO week"] == "2020-W53"
    assert (
        rows("working-days", start="2024-03-01", end="2024-03-05", holidays="2024-03-04")["Working days"] == 1
    )
    assert run("add-days", start="2024-03-01", days=1, kind="Working days", holidays="2024-03-04").startswith(
        "2024-03-05"
    )
    assert (
        rows("age-calculator", birth="2000-02-29", date="2023-02-28")["Age"] == "23 years, 0 months, 0 days"
    )
    assert rows("duration-calculator", input="1h 30m + 2:20:00 - PT10S")["ISO 8601"] == "PT3H49M50S"
    assert duration("-00:00:01.25") == Decimal("-1.25")
    assert (
        run("relative-time", target="2024-01-02T00:00:00+02:00", base="2024-01-01T22:00:00Z")["text"] == "now"
    )


def test_actual_codes_round_trip():
    wifi = run("wifi-qr", ssid=r"Cafe; A", security="WPA / WPA2", password=r"a,b\c", hidden="Yes")
    with Image.open(BytesIO(wifi.data)) as im:
        assert zx.read_barcode(im).text == r"WIFI:T:WPA;S:Cafe\; A;P:a\,b\\c;H:true;;"
    card = run("vcard-qr", first="Zoë", last="Li", email="test@example.test")
    scanned = BY_ID["qr-scanner"].run(
        BY_ID["qr-scanner"].inputs({}, [FileInput("contact.png", card.data, "image/png")])
    )
    assert "BEGIN:VCARD" in scanned["text"] and "FN:Zoë Li" in scanned["text"]
    assert gtin("400638133393", 13) == "4006381333931"
    for slug, input in [("ean-barcode", "4006381333931"), ("upc-barcode", "036000291452")]:
        code = run(slug, input=input)
        with Image.open(BytesIO(code.data)) as im:
            assert zx.read_barcode(im).text.lstrip("0") == input.lstrip("0")
    with pytest.raises(ValueError):
        run("ean-barcode", input="4006381333932")
    assert b"<svg" in run("barcode-generator", kind="Code 39", input="DEMO-1", format="SVG").data


def test_everyday_calculations():
    b = rows("bmi-calculator", weight=70, height=175)
    assert b["Body mass index"] == "22.86 kg/m²" and b["Adult BMI category"] == "Healthy weight"
    assert (
        rows("calorie-calculator", weight=70, height=175, age=30, coefficient="Male", activity="Sedentary")[
            "Estimated resting energy"
        ]
        == "1649 kcal/day"
    )
    assert rows("fuel-cost-calculator", distance=100, efficiency=8, price=2)["Trip cost"] == "16.00"
    assert run("electricity-cost-calculator", watts=1000, hours=2, price=0.2)["rows"][0] == [
        "Day",
        "2",
        "0.40",
    ]
    assert "5:00 /km" in run("pace-calculator", elapsed="25:00", distance=5)["text"]
