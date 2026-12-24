"""Canonical Roman numerals and English words for numbers and monetary amounts."""

import re
from decimal import ROUND_HALF_UP, Decimal, localcontext

from pdfer.developer.model import Tool, choice, field_spec as f

SMALL = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split()
SCALES = [
    "",
    "thousand",
    "million",
    "billion",
    "trillion",
    "quadrillion",
    "quintillion",
    "sextillion",
    "septillion",
    "octillion",
    "nonillion",
    "decillion",
    "undecillion",
    "duodecillion",
    "tredecillion",
    "quattuordecillion",
    "quindecillion",
    "sexdecillion",
    "septendecillion",
    "octodecillion",
    "novemdecillion",
    "vigintillion",
]
ROMAN = [
    (1000, "M"),
    (900, "CM"),
    (500, "D"),
    (400, "CD"),
    (100, "C"),
    (90, "XC"),
    (50, "L"),
    (40, "XL"),
    (10, "X"),
    (9, "IX"),
    (5, "V"),
    (4, "IV"),
    (1, "I"),
]


def roman_digits(n):
    if not 1 <= n <= 3999:
        raise ValueError("Use a whole number from 1 to 3999.")
    parts = []
    for value, symbol in ROMAN:
        count, n = divmod(n, value)
        parts.append(symbol * count)
    return "".join(parts)


def roman(v):
    raw = v.text().strip().upper()
    if re.fullmatch(r"[0-9]{1,5}", raw):
        return roman_digits(int(raw))
    if not re.fullmatch("[MDCLXVI]{1,20}", raw):
        raise ValueError("Enter an integer or a canonical Roman numeral.")
    i = n = 0
    for value, symbol in ROMAN:
        while raw.startswith(symbol, i):
            n += value
            i += len(symbol)
    if i != len(raw) or not 1 <= n <= 3999 or roman_digits(n) != raw:
        raise ValueError("Use canonical Roman notation, such as IV for 4 or IX for 9.")
    return str(n)


def hundreds(n):
    if n < 20:
        return SMALL[n]
    if n < 100:
        return TENS[n // 10] + ("-" + SMALL[n % 10] if n % 10 else "")
    return SMALL[n // 100] + " hundred" + (" " + hundreds(n % 100) if n % 100 else "")


def words(n):
    if n < 0:
        return "minus " + words(-n)
    if n == 0:
        return SMALL[0]
    chunks = []
    while n:
        n, part = divmod(n, 1000)
        chunks.append(part)
    if len(chunks) > len(SCALES):
        raise ValueError("Use up to 66 integer digits.")
    return " ".join(
        hundreds(chunks[i]) + (" " + SCALES[i] if i else "")
        for i in reversed(range(len(chunks)))
        if chunks[i]
    )


def digits(raw):
    raw = raw.strip()
    if not re.fullmatch(r"[+-]?(?:[0-9]{1,66}(?:\.[0-9]{0,40})?|\.[0-9]{1,40})", raw):
        raise ValueError("Enter a decimal number of up to 66 integer digits and 40 fractional digits.")
    positive = raw.lstrip("+-")
    i, _, fraction = positive.partition(".")
    return raw.startswith("-"), int(i or "0"), fraction


def number_words(v):
    negative, integer, fraction = digits(v.text())
    return (
        ("minus " if negative and (integer or any(c != "0" for c in fraction)) else "")
        + words(integer)
        + (" point " + " ".join(SMALL[int(c)] for c in fraction) if fraction else "")
    )


CURRENCIES = {
    "USD": ("dollar", "dollars", "cent", "cents"),
    "CAD": ("Canadian dollar", "Canadian dollars", "cent", "cents"),
    "GBP": ("pound", "pounds", "penny", "pence"),
    "EUR": ("euro", "euros", "cent", "cents"),
    "INR": ("rupee", "rupees", "paisa", "paise"),
    "AUD": ("Australian dollar", "Australian dollars", "cent", "cents"),
}


def amount_words(v):
    raw = v.text().strip()
    digits(raw)
    with localcontext() as ctx:
        ctx.prec = 110
        amount = Decimal(raw).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)
        main, cents = divmod(int(abs(amount) * 100), 100)
    singular, plural, small, smalls = CURRENCIES[v.text("currency")]
    fraction = (
        f"{cents:02}/100"
        if v.text("style") == "Cheque fraction"
        else words(cents) + " " + (small if cents == 1 else smalls)
    )
    return (
        ("minus " if amount < 0 else "")
        + words(main)
        + " "
        + (singular if main == 1 else plural)
        + " and "
        + fraction
    )


TOOLS = [
    Tool(
        "roman-numerals",
        "Roman Numeral Converter",
        roman,
        [f("input", "Integer or Roman numeral", default="1994")],
        "Convert",
    ),
    Tool(
        "number-to-words",
        "Number to Words",
        number_words,
        [f("input", "Number", default="12045.67")],
        "Write in words",
    ),
    Tool(
        "amount-in-words",
        "Amount in Words (Cheque Writer)",
        amount_words,
        [
            f("input", "Amount", default="1200.45"),
            choice("currency", "Currency", list(CURRENCIES)),
            choice("style", "Minor units", ["Words", "Cheque fraction"]),
        ],
        "Write amount",
        "Amounts are rounded to the nearest minor unit, half up.",
    ),
]
