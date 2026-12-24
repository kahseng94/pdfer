"""SI, US customary, imperial, and binary unit conversions."""

from decimal import Decimal as D
from math import gcd, hypot

from pdfer.developer.model import Tool, choice, table

from ._common import dec, display, number

# Factors express one input unit in the category's reference unit.
FACTORS = {
    "Length": {
        "m": "1",
        "km": "1000",
        "cm": ".01",
        "mm": ".001",
        "µm": ".000001",
        "nm": ".000000001",
        "in": ".0254",
        "ft": ".3048",
        "yd": ".9144",
        "mi": "1609.344",
        "nmi": "1852",
    },
    "Mass": {
        "kg": "1",
        "g": ".001",
        "mg": ".000001",
        "µg": ".000000001",
        "tonne": "1000",
        "lb": ".45359237",
        "oz": ".028349523125",
        "stone": "6.35029318",
        "US ton": "907.18474",
        "long ton": "1016.0469088",
    },
    "Temperature": {"°C": 1, "°F": 1, "K": 1, "°R": 1},
    "Speed": {"m/s": "1", "km/h": D(1) / D("3.6"), "mph": ".44704", "ft/s": ".3048", "kn": D(1852) / 3600},
    "Area": {
        "m²": 1,
        "km²": 1000000,
        "cm²": ".0001",
        "mm²": ".000001",
        "ha": 10000,
        "acre": "4046.8564224",
        "ft²": ".09290304",
        "in²": ".00064516",
        "yd²": ".83612736",
        "mi²": "2589988.110336",
    },
    "Volume": {
        "L": 1,
        "mL": ".001",
        "m³": 1000,
        "cm³": ".001",
        "US gal": "3.785411784",
        "US qt": ".946352946",
        "US pt": ".473176473",
        "US cup": ".2365882365",
        "US fl oz": ".0295735295625",
        "US tbsp": ".01478676478125",
        "US tsp": ".00492892159375",
        "imp gal": "4.54609",
        "imp fl oz": ".0284130625",
        "ft³": "28.316846592",
        "in³": ".016387064",
    },
    "Data": {
        "B": 1,
        "bit": ".125",
        **{p + "B": 1000**i for i, p in enumerate(("k", "M", "G", "T", "P"), 1)},
        **{p + "iB": 1024**i for i, p in enumerate("KMGTP", 1)},
    },
    "Time": {"s": 1, "ms": ".001", "µs": ".000001", "min": 60, "h": 3600, "day": 86400, "week": 604800},
    "Energy": {
        "J": 1,
        "kJ": 1000,
        "Wh": 3600,
        "kWh": 3600000,
        "cal": "4.184",
        "kcal": 4184,
        "BTU (IT)": "1055.05585262",
    },
    "Pressure": {
        "Pa": 1,
        "kPa": 1000,
        "MPa": 1000000,
        "bar": 100000,
        "mbar": 100,
        "atm": 101325,
        "psi": "6894.757293168",
        "Torr": D(101325) / 760,
    },
}
UNITS = {u: group for group, items in FACTORS.items() for u in items}


def convert(value, source, target):
    group = UNITS.get(source)
    if group is None or UNITS.get(target) != group:
        raise ValueError("Choose units measuring the same quantity.")
    if group == "Temperature":
        if source == "K":
            kelvin = value
        elif source == "°C":
            kelvin = value + D("273.15")
        elif source == "°F":
            kelvin = (value - D(32)) * 5 / 9 + D("273.15")
        else:
            kelvin = value * 5 / 9
        if kelvin < 0:
            raise ValueError("Temperature is below absolute zero.")
        if target == "K":
            return kelvin
        if target == "°C":
            return kelvin - D("273.15")
        if target == "°F":
            return (kelvin - D("273.15")) * 9 / 5 + 32
        return kelvin * 9 / 5
    return value * D(FACTORS[group][source]) / D(FACTORS[group][target])


def result(v):
    value = dec(v, "value")
    source = v.text("from").split(" · ")[-1]
    target = v.text("to").split(" · ")[-1]
    output = convert(value, source, target)
    return {
        "text": f"{display(output)} {target}",
        **table(
            ["Unit", "Equivalent"],
            [(unit, display(convert(value, source, unit))) for unit in FACTORS[UNITS[source]]],
        ),
    }


def fields(options, a, b):
    return [number("value", "Value", 1), choice("from", "From", options, a), choice("to", "To", options, b)]


def specialized(slug, name, group, a, b):
    return Tool(slug, name, result, fields(list(FACTORS[group]), a, b), "Convert")


def resolution(v):
    width = v.number("width", 1, 1000000, integer=True)
    height = v.number("height", 1, 1000000, integer=True)
    diagonal = v.number("diagonal", 0.001, 100000)
    inches = diagonal / 2.54 if v.text("unit") == "cm" else diagonal
    ppi = hypot(width, height) / inches
    common = gcd(width, height)
    return table(
        ["Property", "Value"],
        [
            ("Pixels", f"{width:,} × {height:,}"),
            ("Megapixels", display(width * height / 1e6)),
            ("Aspect ratio", f"{width // common}:{height // common}"),
            ("Pixel density", f"{ppi:.3f} pixels/in"),
            ("Display size", f"{width / ppi:.3f} × {height / ppi:.3f} in"),
            ("Pixel pitch", f"{25.4 / ppi:.5f} mm"),
        ],
    )


all_units = [g + " · " + u for g, items in FACTORS.items() for u in items]
TOOLS = [
    Tool(
        "unit-converter",
        "Unit Converter",
        result,
        fields(all_units, "Length · m", "Length · ft"),
        "Convert",
        "Choose two units from the same quantity.",
    ),
    specialized("length-converter", "Length Converter", "Length", "m", "ft"),
    specialized("weight-converter", "Weight Converter", "Mass", "kg", "lb"),
    specialized("temperature-converter", "Temperature Converter", "Temperature", "°C", "°F"),
    specialized("speed-converter", "Speed Converter", "Speed", "km/h", "mph"),
    specialized("area-converter", "Area Converter", "Area", "m²", "ft²"),
    specialized("volume-converter", "Volume Converter", "Volume", "L", "US gal"),
    specialized("bytes-converter", "Bytes Converter", "Data", "MiB", "B"),
    Tool(
        "resolution-calculator",
        "Resolution Calculator",
        resolution,
        [
            number("width", "Width (pixels)", 1920),
            number("height", "Height (pixels)", 1080),
            number("diagonal", "Screen diagonal", 24),
            choice("unit", "Diagonal unit", ["in", "cm"]),
        ],
        "Calculate",
    ),
]
