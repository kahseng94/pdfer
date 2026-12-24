"""Illustrative financial arithmetic using user-supplied amounts, rates and periods."""

import math
from decimal import ROUND_HALF_UP, Decimal as D

from pdfer.developer.model import Tool, area, choice, table

from ._common import dec, display, money, number, numbers

PRINCIPAL = number("principal", "Starting amount", 1000)
RATE = number("rate", "Annual rate (%)", 5)
YEARS = number("years", "Years", 10)
MONTHLY = number("deposit", "Monthly contribution", 100)
TIMING = choice("timing", "Contributions", ["End of month", "Beginning of month"])
FREQUENCY = choice("frequency", "Compounding", ["Monthly", "Annually", "Quarterly", "Semiannually", "Daily"])
PER_YEAR = {"Monthly": 12, "Annually": 1, "Quarterly": 4, "Semiannually": 2, "Daily": 365}
CENT = D(".01")


def monthly_growth(v):
    frequency = PER_YEAR.get(v.text("frequency"), 12)
    rate = dec(v, "rate", -99, 200) / 100
    return (1 + rate / frequency) ** (D(frequency) / 12) - 1


def projection(v, sip=False):
    principal = D(0) if sip else dec(v, "principal", 0, "1e15")
    deposit = dec(v, "deposit", 0, "1e15")
    months = v.number("years", 1, 100, integer=True) * 12
    rate = monthly_growth(v)
    balance = principal
    invested = principal
    rows = []
    for month in range(1, months + 1):
        if v.text("timing") == "Beginning of month":
            balance += deposit
        balance *= 1 + rate
        if v.text("timing") != "Beginning of month":
            balance += deposit
        invested += deposit
        if month % 12 == 0:
            rows.append([month // 12, money(invested), money(balance - invested), money(balance)])
    return {
        "text": f"Final value {money(balance)}\nTotal contributed {money(invested)}\nGrowth {money(balance - invested)}",
        **table(["Year", "Total contributed", "Cumulative growth", "Balance"], rows),
    }


def simple(v):
    p = dec(v, "principal", 0, "1e15")
    interest = p * dec(v, "rate", 0, 1000) * dec(v, "years", 0, 300) / 100
    return table(
        ["Amount", "Value"],
        [("Principal", money(p)), ("Simple interest", money(interest)), ("Total", money(p + interest))],
    )


def cagr(v):
    start = v.number("start", 1e-12, 1e20)
    end = v.number("end", 0, 1e20)
    years = v.number("years", 0.001, 1000)
    try:
        rate = math.expm1(math.log(end / start) / years) * 100 if end else -100.0
    except OverflowError:
        raise ValueError("The annualized rate exceeds the calculation range.") from None
    return {
        "text": f"{rate:.6g}%",
        **table(
            ["Measure", "Value"],
            [("Total growth", f"{(end / start - 1) * 100:.6g}%"), ("Annualized growth", f"{rate:.6g}%")],
        ),
    }


def discount(v):
    price = dec(v, "price", 0, "1e15")
    discounts = numbers(v.text("discounts"))
    if any(d < 0 or d > 100 for d in discounts):
        raise ValueError("Each discount must be between 0 and 100 percent.")
    remaining = D(1)
    for d in discounts:
        remaining *= 1 - d / 100
    sale = price * remaining
    return table(
        ["Measure", "Value"],
        [
            ("Final price", money(sale)),
            ("You save", money(price - sale)),
            ("Effective discount", display((1 - remaining) * 100) + "%"),
        ],
    )


def tax(v):
    amount = dec(v, "amount", 0, "1e15")
    rate = dec(v, "rate", 0, 1000) / 100
    net = amount / (1 + rate) if v.text("mode") == "Remove included tax" else amount
    return table(
        ["Measure", "Amount"],
        [("Before tax", money(net)), ("Tax", money(net * rate)), ("Including tax", money(net * (1 + rate)))],
    )


def tips(v):
    bill = dec(v, "bill", 0, "1e15")
    rate = dec(v, "tip", 0, 1000) / 100
    people = v.number("people", 1, 10000, integer=True)
    base = bill.quantize(CENT, rounding=ROUND_HALF_UP)
    tip = (bill * rate).quantize(CENT, rounding=ROUND_HALF_UP)
    total = base + tip
    cents, remainder = divmod(int(total * 100), people)
    split = [(people - remainder, money(D(cents) / 100))]
    if remainder:
        split.append((remainder, money(D(cents + 1) / 100)))
    return {
        "text": f"Bill {money(base)}\nTip {money(tip)}\nTotal {money(total)}",
        **table(["People", "Amount per person"], split),
    }


def unit_price(v):
    price1, price2 = (dec(v, k, 0, "1e15") for k in ("price1", "price2"))
    size1, size2 = (dec(v, k, "0.000000001", "1e15") for k in ("size1", "size2"))
    a, b = price1 / size1, price2 / size2
    answer = (
        "Equal unit prices" if a == b else ("Pack A" if a < b else "Pack B") + " has the lower unit price"
    )
    return {"text": answer, **table(["Package", "Price per unit"], [("A", display(a)), ("B", display(b))])}


def doubling(v):
    rate = v.number("rate", 0.000001, 1000)
    return table(
        ["Method", "Years to double"],
        [
            ("Rule of 72", round(72 / rate, 5)),
            ("Annual compounding", round(math.log(2) / math.log1p(rate / 100), 5)),
        ],
    )


def inflation(v):
    start = dec(v, "principal", 0, "1e15")
    rate = dec(v, "rate", -99, 200) / 100
    years = dec(v, "years", 0, 100)
    factor = (1 + rate) ** years
    return table(
        ["Measure", "Amount"],
        [
            ("Future cost of today's purchase", money(start * factor)),
            ("Today's purchasing power of the future amount", money(start / factor)),
        ],
    )


def goal(v):
    balance = dec(v, "principal", 0, "1e15")
    target = dec(v, "target", 0, "1e15")
    payment = dec(v, "deposit", 0, "1e15")
    rate = monthly_growth(v)
    if balance >= target:
        return "Goal reached at the starting balance."
    if not rate:
        if not payment:
            raise ValueError("The goal cannot be reached with this starting balance and zero contributions.")
        duration = (target - balance) / payment
    else:
        # B_n = B_0 (1+r)^n + p ((1+r)^n - 1)/r, with end-of-month contributions.
        start = balance * rate + payment
        end = target * rate + payment
        if start <= 0 or end <= 0:
            raise ValueError("This contribution and rate do not reach the goal.")
        duration = (end / start).ln() / (1 + rate).ln()
    months = math.ceil(duration)
    if months > 1200000:
        raise ValueError("This plan takes more than 100,000 years.")

    # Remove decimal rounding at an exact monthly boundary.
    def projected(n):
        return (
            balance + n * payment
            if not rate
            else balance * (1 + rate) ** n + payment * ((1 + rate) ** n - 1) / rate
        )

    if months > 0 and projected(months - 1) >= target:
        months -= 1
    while projected(months) < target:
        months += 1
    return table(
        ["Measure", "Value"],
        [
            ("Months", months),
            ("Years and months", f"{months // 12} years, {months % 12} months"),
            ("Balance when reached", money(projected(months))),
            ("Starting balance and contributions", money(balance + payment * months)),
        ],
    )


def loan(v, mortgage=False):
    if mortgage:
        price = dec(v, "price", CENT, "1e15")
        down = dec(v, "down", 0, price)
        amount = price - down
        if amount <= 0:
            raise ValueError("Use a down payment below the purchase price.")
        count = v.number("years", 1, 100, integer=True) * 12
    else:
        amount = dec(v, "principal", CENT, "1e15")
        count = v.number("months", 1, 1200, integer=True)
    amount = amount.quantize(CENT, rounding=ROUND_HALF_UP)
    if amount < CENT:
        raise ValueError("The financed amount must be at least one cent.")
    rate = dec(v, "rate", 0, 100) / 1200
    discount = 1 - (1 + rate) ** (-count)
    scheduled = amount * rate / discount if discount else amount / count
    # A cent-denominated payment must cover the rounded interest and retire principal.
    scheduled = max(
        scheduled.quantize(CENT, rounding=ROUND_HALF_UP),
        (amount * rate).quantize(CENT, rounding=ROUND_HALF_UP) + CENT,
    )
    extra = dec(v, "extra", 0, "1e15").quantize(CENT, rounding=ROUND_HALF_UP)
    balance = amount
    interest_sum = D(0)
    rows = []
    for month in range(1, count + 1):
        interest = (balance * rate).quantize(CENT, rounding=ROUND_HALF_UP)
        if month == count:
            principal = balance
        else:
            principal = min(balance, scheduled + extra - interest)
        interest_sum += interest
        balance -= principal
        rows.append([month, money(principal + interest), money(principal), money(interest), money(balance)])
        if balance <= 0:
            break
    message = [
        f"Monthly principal and interest {money(scheduled)}",
        f"Total interest {money(interest_sum)}",
        f"Total principal and interest {money(amount + interest_sum)}",
        f"Payoff in {len(rows)} months",
    ]
    if mortgage:
        carrying = (dec(v, "tax", 0, "1e15") + dec(v, "insurance", 0, "1e15")) / 12 + dec(
            v, "fees", 0, "1e15"
        )
        message.insert(1, f"Monthly payment including tax, insurance and fees {money(scheduled + carrying)}")
    return {
        "text": "\n".join(message),
        **table(["Month", "Payment", "Principal", "Interest", "Balance"], rows),
    }


LOAN = [
    number("principal", "Loan amount", 25000),
    number("rate", "Annual interest rate (%)", 6),
    number("months", "Term (months)", 60),
    number("extra", "Extra principal each month", 0),
]
TIPS = [
    number("bill", "Bill before tip", 85),
    number("tip", "Tip (%)", 18),
    number("people", "Number of people", 3),
]
TOOLS = [
    Tool(
        "compound-interest",
        "Compound Interest",
        projection,
        [PRINCIPAL, RATE, YEARS, MONTHLY, FREQUENCY, TIMING],
        "Project growth",
        "Deposits are valued monthly at the equivalent compounding rate.",
    ),
    Tool(
        "cagr-calculator",
        "CAGR Calculator",
        cagr,
        [number("start", "Starting value", 1000), number("end", "Ending value", 1500), YEARS],
        "Calculate CAGR",
    ),
    Tool("loan-calculator", "Loan Calculator", loan, LOAN, "Calculate payments"),
    Tool("emi-calculator", "EMI Calculator", loan, LOAN, "Calculate installment"),
    Tool(
        "mortgage-calculator",
        "Mortgage Calculator",
        lambda v: loan(v, True),
        [
            number("price", "Purchase price", 350000),
            number("down", "Down payment", 70000),
            number("rate", "Annual interest rate (%)", 5),
            number("years", "Term (years)", 30),
            number("tax", "Annual property tax", 3600),
            number("insurance", "Annual insurance", 1200),
            number("fees", "Monthly association fees", 0),
            number("extra", "Extra principal each month", 0),
        ],
        "Calculate mortgage",
    ),
    Tool(
        "discount-calculator",
        "Discount Calculator",
        discount,
        [
            number("price", "Original price", 100),
            area("Discount percentages in order", "20, 10", "discounts"),
        ],
        "Calculate savings",
    ),
    Tool("tip-calculator", "Tip Calculator", tips, TIPS, "Calculate tip"),
    Tool(
        "split-bill",
        "Split Bill Calculator",
        tips,
        TIPS,
        "Split bill",
        "The split distributes any leftover cents across the group.",
    ),
    Tool("simple-interest", "Simple Interest", simple, [PRINCIPAL, RATE, YEARS], "Calculate interest"),
    Tool(
        "sip-calculator",
        "SIP Calculator",
        lambda v: projection(v, True),
        [MONTHLY, RATE, YEARS, TIMING],
        "Project investments",
        "Monthly installments use the annual nominal return compounded monthly.",
    ),
    Tool(
        "inflation-calculator",
        "Inflation Calculator",
        inflation,
        [number("principal", "Amount today", 100), number("rate", "Annual inflation (%)", 3), YEARS],
        "Calculate purchasing power",
    ),
    Tool(
        "savings-goal",
        "Savings Goal Calculator",
        goal,
        [PRINCIPAL, number("target", "Savings goal", 10000), MONTHLY, RATE],
        "Calculate time to goal",
        "Contributions are made at the end of each month.",
    ),
    Tool("rule-of-72", "Rule of 72", doubling, [RATE], "Estimate doubling time"),
    Tool(
        "unit-price",
        "Unit Price Comparison",
        unit_price,
        [
            number("price1", "Pack A price", 4),
            number("size1", "Pack A quantity", 500),
            number("price2", "Pack B price", 7),
            number("size2", "Pack B quantity", 1000),
        ],
        "Compare",
        "Enter both quantities in the same unit.",
    ),
    Tool(
        "vat-calculator",
        "VAT / GST / Sales Tax",
        tax,
        [
            number("amount", "Amount", 120),
            number("rate", "Tax rate (%)", 20),
            choice("mode", "Operation", ["Add tax", "Remove included tax"]),
        ],
        "Calculate tax",
    ),
]
