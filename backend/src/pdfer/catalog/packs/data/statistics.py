"""Descriptive statistics with linear-interpolated sample quantiles."""

from collections import Counter
from decimal import Decimal, DecimalException, localcontext
import re

from pdfer.developer.model import Tool, area, field_spec as f, table

SAMPLE = area("Numbers (separated by spaces, commas or new lines)", "2, 3, 4, 4, 5, 6, 10, 45")


def values(text):
    raw = [n for n in re.split(r"[\s,;]+", text.strip()) if n]
    if not raw or len(raw) > 100000:
        raise ValueError("Enter 1 to 100,000 numbers.")
    try:
        out = [Decimal(n) for n in raw]
    except DecimalException:
        raise ValueError("Enter decimal numbers separated by spaces, commas or new lines.") from None
    if any(not x.is_finite() or (x and abs(x.adjusted()) > 250) for x in out):
        raise ValueError("Enter finite numbers with decimal exponents from -250 to 250.")
    return sorted(out)


def percentile(data, p):
    pos = (len(data) - 1) * p / 100
    lo = int(pos)
    weight = pos - lo
    return data[lo] + (data[min(lo + 1, len(data) - 1)] - data[lo]) * weight


def display(x):
    if isinstance(x, str):
        return x
    if x == 0:
        return "0"
    if abs(x.adjusted()) > 12:
        return format(x.normalize(), ".11E")
    return format(Decimal(format(x, ".12g")).normalize(), "f")


def summarize(v, mode):
    with localcontext() as ctx:
        ctx.prec = 60
        data = values(v.text())
        n = len(data)
        mean = sum(data, Decimal(0)) / n
        # Subtract the mean first to avoid cancellation in E[X²] - E[X]².
        squares = sum(((x - mean) ** 2 for x in data), Decimal(0))
        pop = squares / n
        sample = squares / (n - 1) if n > 1 else None
        sd = [
            ("Population variance", display(pop)),
            ("Population standard deviation", display(pop.sqrt())),
            ("Sample variance", display(sample) if sample is not None else "Requires at least two values"),
            (
                "Sample standard deviation",
                display(sample.sqrt()) if sample is not None else "Requires at least two values",
            ),
        ]
        if mode == "sd":
            return table(["Statistic", "Value"], [("Count", n), ("Mean", display(mean)), *sd])
        q1 = percentile(data, Decimal(25))
        q3 = percentile(data, Decimal(75))
        iqr = q3 - q1
        quantiles = [
            ("Q1 (P25)", display(q1)),
            ("Median (P50)", display(percentile(data, Decimal(50)))),
            ("Q3 (P75)", display(q3)),
            ("Interquartile range", display(iqr)),
        ]
        if mode == "percentile":
            cuts = values(v.text("percentiles"))
            if len(cuts) > 101 or any(p < 0 or p > 100 for p in cuts):
                raise ValueError("Choose up to 101 percentiles in the range 0 to 100.")
            return table(
                ["Measure", "Value"],
                [
                    *quantiles,
                    *[("P" + display(p), display(percentile(data, p))) for p in dict.fromkeys(cuts)],
                ],
            )
        freq = Counter(data)
        highest = max(freq.values())
        modes = (
            ", ".join(display(x) for x in freq if freq[x] == highest) if highest > 1 else "No repeated value"
        )
        low, high = q1 - Decimal("1.5") * iqr, q3 + Decimal("1.5") * iqr
        outliers = [x for x in data if x < low or x > high]
        rows = [
            ("Count", n),
            ("Sum", display(sum(data))),
            ("Mean", display(mean)),
            ("Mode", modes),
            ("Minimum", display(data[0])),
            ("Maximum", display(data[-1])),
            ("Range", display(data[-1] - data[0])),
            *quantiles,
            ("P10", display(percentile(data, Decimal(10)))),
            ("P90", display(percentile(data, Decimal(90)))),
            *sd,
            ("Lower outlier fence", display(low)),
            ("Upper outlier fence", display(high)),
            ("Outliers (1.5 × IQR)", ", ".join(display(x) for x in outliers) or "None"),
        ]
        return table(["Statistic", "Value"], rows)


STAT_TOOLS = [
    Tool(
        "statistics-calculator", "Statistics Calculator", lambda v: summarize(v, "all"), [SAMPLE], "Analyze"
    ),
    Tool(
        "standard-deviation",
        "Standard Deviation Calculator",
        lambda v: summarize(v, "sd"),
        [SAMPLE],
        "Calculate deviations",
    ),
    Tool(
        "percentile-calculator",
        "Percentile Calculator",
        lambda v: summarize(v, "percentile"),
        [SAMPLE, f("percentiles", "Percentiles", default="10,25,50,75,90,95,99")],
        "Calculate percentiles",
        "Uses linear interpolation at (n − 1) × p/100.",
    ),
]
