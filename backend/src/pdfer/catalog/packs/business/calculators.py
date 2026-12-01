"""Business arithmetic using the units and rates entered by the user."""

from decimal import Decimal, DecimalException, ROUND_CEILING, ROUND_HALF_UP, localcontext
import re

from pdfer.developer.model import Tool, choice, field_spec, table

HUNDRED = Decimal(100)
CENT = Decimal("0.01")


def amount(raw, label, minimum=Decimal(0), *, positive=False):
    if len(str(raw)) > 45:
        raise ValueError(f"{label} is too large.")
    try:
        result = Decimal(str(raw).strip())
    except DecimalException:
        raise ValueError(f"Enter a decimal number for {label}.") from None
    if not result.is_finite() or abs(result) > Decimal("1e18") or result.as_tuple().exponent < -12:
        raise ValueError(f"Use a finite value of at most 18 integer and 12 decimal places for {label}.")
    if minimum is not None and result < minimum or positive and result <= 0:
        raise ValueError(f"{label} must be {'positive' if positive else 'at least ' + str(minimum)}.")
    return result


def number(v, key, *, positive=False, minimum=Decimal(0)):
    return amount(v.text(key), key.replace("_", " "), minimum, positive=positive)


def currency_code(raw):
    name = raw.strip().upper()
    if not re.fullmatch("[A-Z]{3}", name):
        raise ValueError("Enter a three-letter currency code, such as USD or CAD.")
    return name


def rounded(value, digits=2):
    quantum = Decimal(1).scaleb(-digits)
    with localcontext() as ctx:
        ctx.prec = max(40, value.adjusted() + digits + 4)
        return value.quantize(quantum, rounding=ROUND_HALF_UP)


def money(value, currency):
    return f"{currency} {rounded(value):,.2f}"


def percentage(value):
    return f"{rounded(value):,.2f}%"


def totals(values):
    return table(["Measure", "Result"], values)


def field(key, label, default):
    return field_spec(key, label, "number", default)


CURRENCY = field_spec("currency", "Currency code", default="USD")


def pay(v):
    currency = currency_code(v.text("currency"))
    salary = number(v, "pay")
    hours = number(v, "hours", positive=True)
    weeks = number(v, "weeks", positive=True)
    factors = {"Hourly": hours * weeks, "Weekly": weeks, "Monthly": Decimal(12), "Yearly": Decimal(1)}
    annual = salary * factors[v.text("frequency")]
    return totals([(label, money(annual / factor, currency)) for label, factor in factors.items()])


def investment(v):
    currency = currency_code(v.text("currency"))
    initial, final, years = (
        number(v, "invested", positive=True),
        number(v, "final"),
        number(v, "years", positive=True),
    )
    gain = final - initial
    try:
        annual = (final / initial) ** (Decimal(1) / years) - 1
        if annual.adjusted() > 100:
            raise ValueError("The selected period produces an annualized rate beyond the display range.")
    except DecimalException:
        raise ValueError("The annualized rate is outside the display range.") from None
    return totals(
        [
            ("Gain or loss", money(gain, currency)),
            ("Return on investment", percentage(HUNDRED * gain / initial)),
            ("Annualized return", percentage(HUNDRED * annual)),
        ]
    )


def freelance(v):
    currency = currency_code(v.text("currency"))
    income, costs, tax = number(v, "income"), number(v, "costs"), number(v, "tax")
    if tax >= HUNDRED:
        raise ValueError("The tax rate must be below 100%.")
    days = number(v, "days", positive=True) * number(v, "weeks", positive=True)
    hours = number(v, "hours", positive=True)
    revenue = costs + income / (1 - tax / HUNDRED)
    return totals(
        [
            ("Annual billings needed", money(revenue, currency)),
            ("Billable days", str(days.normalize())),
            ("Day rate", money(revenue / days, currency)),
            ("Hourly rate", money(revenue / days / hours, currency)),
        ]
    )


def margins(v, from_markup=False):
    currency = currency_code(v.text("currency"))
    cost = number(v, "cost")
    if from_markup:
        markup = number(v, "markup", minimum=Decimal("-100"))
        price = cost * (1 + markup / HUNDRED)
    else:
        price = number(v, "price")
    profit = price - cost
    return totals(
        [
            ("Selling price", money(price, currency)),
            ("Profit per unit", money(profit, currency)),
            ("Profit margin", percentage(HUNDRED * profit / price) if price else "Undefined at zero revenue"),
            ("Markup on cost", percentage(HUNDRED * profit / cost) if cost else "Undefined at zero cost"),
        ]
    )


def break_even(v):
    currency = currency_code(v.text("currency"))
    fixed, price, variable = number(v, "fixed"), number(v, "price"), number(v, "variable")
    contribution = price - variable
    if fixed and contribution <= 0:
        raise ValueError("The selling price must exceed variable cost to cover fixed costs.")
    units = (fixed / contribution).to_integral_value(rounding=ROUND_CEILING) if fixed else Decimal(0)
    return totals(
        [
            ("Contribution per unit", money(contribution, currency)),
            ("Whole units to break even", str(units)),
            ("Revenue at that volume", money(units * price, currency)),
        ]
    )


def revenue(v):
    currency = currency_code(v.text("currency"))
    start = number(v, "units") * number(v, "price")
    months = v.number("months", 0, 120, integer=True)
    growth = number(v, "growth", minimum=Decimal("-100"))
    if growth > 1000:
        raise ValueError("Choose monthly growth between -100% and 1,000%.")
    monthly, cumulative = start, start
    rows = [(0, money(monthly, currency), money(cumulative, currency))]
    for month in range(1, months + 1):
        monthly *= 1 + growth / HUNDRED
        cumulative += monthly
        rows.append((month, money(monthly, currency), money(cumulative, currency)))
    return table(["Month", "Revenue", "Cumulative revenue"], rows)


def commission(v):
    currency = currency_code(v.text("currency"))
    earned = number(v, "sales") * number(v, "rate") / HUNDRED
    base = number(v, "base")
    return totals(
        [
            ("Base earnings", money(base, currency)),
            ("Commission", money(earned, currency)),
            ("Total earnings", money(base + earned, currency)),
        ]
    )


def roas(v):
    spend = number(v, "spend", positive=True)
    factor = number(v, "attributed") / spend
    return totals(
        [
            ("Return on ad spend", f"{rounded(factor):,.2f}×"),
            ("Revenue as a share of ad spend", percentage(HUNDRED * factor)),
        ]
    )


def rate(v, numerator, denominator, label):
    return totals(
        [(label, percentage(HUNDRED * number(v, numerator) / number(v, denominator, positive=True)))]
    )


def ad_cost(v, per_thousand):
    currency = currency_code(v.text("currency"))
    count = number(v, "impressions" if per_thousand else "clicks", positive=True)
    cost = number(v, "spend") * (1000 if per_thousand else 1) / count
    return totals(
        [("Cost per thousand impressions" if per_thousand else "Cost per click", money(cost, currency))]
    )


CALCULATORS = [
    Tool(
        "salary-calculator",
        "Hourly ↔ Annual Salary",
        pay,
        [
            field("pay", "Pay amount", 30),
            choice("frequency", "Pay period", ["Hourly", "Weekly", "Monthly", "Yearly"]),
            field("hours", "Hours per working week", 40),
            field("weeks", "Paid weeks per year", 52),
            CURRENCY,
        ],
        "Convert pay",
    ),
    Tool(
        "roi-calculator",
        "ROI Calculator",
        investment,
        [
            field("invested", "Initial investment", 10000),
            field("final", "Final value including distributions", 12500),
            field("years", "Years held", 2),
            CURRENCY,
        ],
        "Calculate return",
    ),
    Tool(
        "freelance-rate-calculator",
        "Freelance Rate Calculator",
        freelance,
        [
            field("income", "Annual after-tax income goal", 60000),
            field("costs", "Deductible annual business costs", 12000),
            field("tax", "Estimated tax on profit (%)", 25),
            field("days", "Billable days per week", 4),
            field("weeks", "Working weeks per year", 46),
            field("hours", "Billable hours per day", 6),
            CURRENCY,
        ],
        "Calculate rates",
    ),
    Tool(
        "profit-margin",
        "Profit Margin Calculator",
        margins,
        [field("cost", "Cost per unit", 60), field("price", "Selling price per unit", 100), CURRENCY],
        "Calculate margins",
    ),
    Tool(
        "markup-calculator",
        "Markup Calculator",
        lambda v: margins(v, True),
        [field("cost", "Cost per unit", 60), field("markup", "Markup on cost (%)", 50), CURRENCY],
        "Calculate price",
    ),
    Tool(
        "break-even-calculator",
        "Break-even Calculator",
        break_even,
        [
            field("fixed", "Fixed costs", 3000),
            field("variable", "Variable cost per unit", 12),
            field("price", "Selling price per unit", 30),
            CURRENCY,
        ],
        "Calculate break-even",
    ),
    Tool(
        "revenue-calculator",
        "Revenue Calculator",
        revenue,
        [
            field("units", "Units sold in the starting month", 100),
            field("price", "Revenue per unit", 20),
            field("growth", "Monthly growth (%)", 5),
            field("months", "Months to project", 12),
            CURRENCY,
        ],
        "Project revenue",
    ),
    Tool(
        "commission-calculator",
        "Commission Calculator",
        commission,
        [
            field("sales", "Sales", 10000),
            field("rate", "Commission rate (%)", 8),
            field("base", "Base earnings for the same period", 1000),
            CURRENCY,
        ],
        "Calculate commission",
    ),
    Tool(
        "roas-calculator",
        "ROAS Calculator",
        roas,
        [field("spend", "Ad spend", 1000), field("attributed", "Attributed revenue", 3500)],
        "Calculate ROAS",
    ),
    Tool(
        "conversion-rate",
        "Conversion Rate Calculator",
        lambda v: rate(v, "conversions", "visitors", "Conversion rate"),
        [field("conversions", "Conversions", 75), field("visitors", "Visitors", 1500)],
        "Calculate conversion rate",
    ),
    Tool(
        "ctr-calculator",
        "Click-through Rate Calculator",
        lambda v: rate(v, "clicks", "impressions", "Click-through rate"),
        [field("clicks", "Clicks", 120), field("impressions", "Impressions", 8000)],
        "Calculate CTR",
    ),
    Tool(
        "cpm-calculator",
        "CPM Calculator",
        lambda v: ad_cost(v, True),
        [field("spend", "Campaign spend", 100), field("impressions", "Impressions", 15000), CURRENCY],
        "Calculate CPM",
    ),
    Tool(
        "cpc-calculator",
        "CPC Calculator",
        lambda v: ad_cost(v, False),
        [field("spend", "Campaign spend", 100), field("clicks", "Clicks", 125), CURRENCY],
        "Calculate CPC",
    ),
]
