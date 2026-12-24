"""Adult reference estimates, travel costs and running pace arithmetic.

BMI categories follow the CDC adult cutoffs:
https://www.cdc.gov/bmi/adult-calculator/bmi-categories.html
Resting energy follows Mifflin et al. (1990), https://pubmed.ncbi.nlm.nih.gov/2305711/.
"""

from decimal import Decimal

from pdfer.developer.model import Tool, choice, field_spec as f, table

from ._common import dec, display, money, number
from .calendar_tools import duration

SIZE_FIELDS = [
    number("weight", "Weight", 70),
    choice("mass_unit", "Weight unit", ["kg", "lb"]),
    number("height", "Height", 175),
    choice("height_unit", "Height unit", ["cm", "in"]),
]


def measurements(v):
    kg = v.number("weight", 0.01, 2000) * (0.45359237 if v.text("mass_unit") == "lb" else 1)
    cm = v.number("height", 0.1, 400) * (2.54 if v.text("height_unit") == "in" else 1)
    if not 30 <= cm <= 300:
        raise ValueError("Enter an adult height between 30 and 300 cm, or its equivalent in inches.")
    return kg, cm


def bmi(v):
    kg, cm = measurements(v)
    m = cm / 100
    index = kg / (m * m)
    category = (
        "Underweight"
        if index < 18.5
        else "Healthy weight"
        if index < 25
        else "Overweight"
        if index < 30
        else "Obesity"
    )
    label = v.text("mass_unit")
    factor = 1 / 0.45359237 if label == "lb" else 1
    return table(
        ["Measure", "Value"],
        [
            ("Body mass index", f"{index:.2f} kg/m²"),
            ("Adult BMI category", category),
            (
                "Healthy BMI weight range",
                f"{18.5 * m * m * factor:.2f} to below {25 * m * m * factor:.2f} {label}",
            ),
        ],
    )


ACTIVITY = {
    "Sedentary": 1.2,
    "Lightly active": 1.375,
    "Moderately active": 1.55,
    "Very active": 1.725,
    "Extremely active": 1.9,
}


def calories(v):
    kg, cm = measurements(v)
    age = v.number("age", 19, 120, integer=True)
    basal = 10 * kg + 6.25 * cm - 5 * age + (5 if v.text("coefficient") == "Male" else -161)
    if basal <= 0:
        raise ValueError("These measurements fall outside this adult estimation formula.")
    total = basal * ACTIVITY[v.text("activity")]
    rows = [
        ("Estimated resting energy", f"{basal:.0f} kcal/day"),
        ("Estimated maintenance", f"{total:.0f} kcal/day"),
    ]
    if kg / (cm / 100) ** 2 >= 18.5:
        rows.append(("Illustrative 10% deficit", f"{total * 0.9:.0f} kcal/day"))
    rows.append(("Illustrative 10% surplus", f"{total * 1.1:.0f} kcal/day"))
    return table(["Estimate", "Energy"], rows)


def fuel(v):
    km = dec(v, "distance", 0, "1e12") * (Decimal("1.609344") if v.text("distance_unit") == "mi" else 1)
    efficiency = dec(v, "efficiency", ".00000001", "1e9")
    unit = v.text("efficiency_unit")
    price = dec(v, "price", 0, "1e9")
    us = Decimal("3.785411784")
    imperial = Decimal("4.54609")
    if unit == "L/100 km":
        litres = km * efficiency / 100
    elif unit == "km/L":
        litres = km / efficiency
    else:
        litres = km / Decimal("1.609344") / efficiency * (us if unit == "US mpg" else imperial)
    per_litre = price / {"L": Decimal(1), "US gal": us, "imp gal": imperial}[v.text("price_unit")]
    total = litres * per_litre
    return table(
        ["Measure", "Value"],
        [
            ("Fuel required (L)", display(litres)),
            ("Fuel required (US gal)", display(litres / us)),
            ("Trip cost", money(total)),
            ("Cost per km", display(total / km) if km else "—"),
        ],
    )


def electricity(v):
    kw = dec(v, "watts", 0, "1e10") / 1000
    hours = dec(v, "hours", 0, 24)
    rate = dec(v, "price", 0, "1e9")
    daily = kw * hours
    return table(
        ["Period", "Energy (kWh)", "Cost"],
        [
            (name, display(daily * days), money(daily * days * rate))
            for name, days in [("Day", 1), ("30 days", 30), ("Year (365 days)", 365)]
        ],
    )


def clock_str(s):
    seconds = round(s)
    h, rem = divmod(seconds, 3600)
    m, sec = divmod(rem, 60)
    return f"{h}:{m:02}:{sec:02}" if h else f"{m}:{sec:02}"


def pace(v):
    km = v.number("distance", 0.000001, 100000) * (1.609344 if v.text("unit") == "mi" else 1)
    seconds = float(duration(v.text("elapsed")))
    if not 0 < seconds <= 1e12:
        raise ValueError("Enter a positive elapsed time.")
    per = seconds / km
    exponent = 1.06 if v.text("model") == "Riegel (1.06)" else 1
    result = f"Pace {clock_str(per)} /km · {clock_str(per * 1.609344)} /mi\nSpeed {3600 / per:.3f} km/h · {3600 / per / 1.609344:.3f} mph"
    return {
        "text": result,
        **table(
            ["Distance", "Estimated finish"],
            [
                (name, clock_str(seconds * (dist / km) ** exponent))
                for name, dist in [("5K", 5), ("10K", 10), ("Half marathon", 21.0975), ("Marathon", 42.195)]
            ],
        ),
    }


TOOLS = [
    Tool(
        "bmi-calculator",
        "BMI Calculator",
        bmi,
        SIZE_FIELDS,
        "Calculate BMI",
        "CDC adult screening categories apply to ages 20 and over.",
    ),
    Tool(
        "calorie-calculator",
        "Calorie Calculator (TDEE)",
        calories,
        [
            *SIZE_FIELDS,
            number("age", "Age (years)", 30),
            choice("coefficient", "Mifflin–St Jeor sex coefficient", ["Female", "Male"]),
            choice("activity", "Activity level", list(ACTIVITY)),
        ],
        "Estimate daily energy",
        "Adult estimates use the Mifflin–St Jeor resting-energy equation and the selected activity multiplier.",
    ),
    Tool(
        "fuel-cost-calculator",
        "Fuel Cost Calculator",
        fuel,
        [
            number("distance", "Trip distance", 250),
            choice("distance_unit", "Distance unit", ["km", "mi"]),
            number("efficiency", "Fuel economy", 7),
            choice("efficiency_unit", "Economy unit", ["L/100 km", "km/L", "US mpg", "Imperial mpg"]),
            number("price", "Fuel price", 1.65),
            choice("price_unit", "Price per", ["L", "US gal", "imp gal"]),
        ],
        "Calculate trip cost",
    ),
    Tool(
        "electricity-cost-calculator",
        "Electricity Cost Calculator",
        electricity,
        [
            number("watts", "Device power (watts)", 100),
            number("hours", "Hours used per day", 6),
            number("price", "Electricity price per kWh", 0.15),
        ],
        "Estimate running cost",
    ),
    Tool(
        "pace-calculator",
        "Running Pace Calculator",
        pace,
        [
            number("distance", "Distance", 5),
            choice("unit", "Distance unit", ["km", "mi"]),
            f("elapsed", "Elapsed time (MM:SS or H:MM:SS)", default="25:00"),
            choice("model", "Race prediction", ["Constant pace", "Riegel (1.06)"]),
        ],
        "Calculate pace",
    ),
]
