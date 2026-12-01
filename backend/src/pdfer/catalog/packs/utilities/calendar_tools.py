"""Calendar and duration calculations with explicit endpoint conventions."""

import calendar
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pdfer.developer.model import Tool, area, choice, field_spec as f, table
from ._common import number


def day(raw, default=None):
    if not raw.strip() and default is not None:
        return default
    try:
        return date.fromisoformat(raw.strip())
    except ValueError:
        raise ValueError("Enter a calendar date in YYYY-MM-DD format.") from None


def holidays(raw):
    return {day(item) for item in re.split(r"[,;\s]+", raw.strip()) if item}


def weekdays(start, end, excluded=frozenset()):
    """Signed weekday count over the half-open interval [start, end)."""
    if end < start:
        return -weekdays(end, start, excluded)
    weeks, extra = divmod((end - start).days, 7)
    return (
        weeks * 5
        + sum((start.weekday() + i) % 7 < 5 for i in range(extra))
        - sum(start <= d < end and d.weekday() < 5 for d in excluded)
    )


def difference(v):
    start, end = day(v.text("start")), day(v.text("end"), date.today())
    days = (end - start).days
    return table(
        ["Measure", "Value"],
        [("Calendar days", days), ("Weeks", round(days / 7, 5)), ("Weekdays", weekdays(start, end))],
    )


def working(v):
    start, end = day(v.text("start")), day(v.text("end"), date.today())
    direction = 1 if end >= start else -1
    low, high = sorted((start, end))
    closed = holidays(v.text("holidays"))
    count = weekdays(low, high, closed)
    if v.text("include") == "Include both dates" and high.weekday() < 5 and high not in closed:
        count += 1
    return table(
        ["Measure", "Value"],
        [
            ("Working days", count * direction),
            (
                "Excluded holidays",
                sum(
                    low <= d <= high
                    and d.weekday() < 5
                    and (d != high or v.text("include") == "Include both dates")
                    for d in closed
                ),
            ),
        ],
    )


def add_days(v):
    start = day(v.text("start"), date.today())
    n = v.number("days", -366000, 366000, integer=True)
    if v.text("kind") == "Calendar days":
        end = start + timedelta(days=n)
    else:
        end = start
        left = abs(n)
        step = timedelta(days=1 if n >= 0 else -1)
        closed = holidays(v.text("holidays"))
        while left:
            end += step
            if end.weekday() < 5 and end not in closed:
                left -= 1
    return f"{end.isoformat()} ({end.strftime('%A')})"


def week(v):
    d = day(v.text("date"), date.today())
    year, w, n = d.isocalendar()
    monday = d - timedelta(days=n - 1)
    return table(
        ["Measure", "Value"],
        [
            ("ISO week", f"{year}-W{w:02}"),
            ("ISO weekday", n),
            ("Day of year", d.timetuple().tm_yday),
            ("Monday", monday.isoformat()),
            ("Sunday", (monday + timedelta(days=6)).isoformat()),
        ],
    )


def add_months(d, months):
    year, month0 = divmod((d.year - 1) * 12 + d.month - 1 + months, 12)
    year += 1
    return date(year, month0 + 1, min(d.day, calendar.monthrange(year, month0 + 1)[1]))


def age(v):
    born = day(v.text("birth"))
    as_at = day(v.text("date"), date.today())
    if as_at < born:
        raise ValueError("The reference date must be on or after birth.")
    total_months = (as_at.year - born.year) * 12 + as_at.month - born.month
    if add_months(born, total_months) > as_at:
        total_months -= 1
    years, months = divmod(total_months, 12)
    days = (as_at - add_months(born, total_months)).days
    anniversary = add_months(born, (as_at.year - born.year) * 12)
    next_birthday = (
        anniversary if anniversary >= as_at else add_months(born, (as_at.year - born.year + 1) * 12)
    )
    return table(
        ["Measure", "Value"],
        [
            ("Age", f"{years} years, {months} months, {days} days"),
            ("Total days", (as_at - born).days),
            ("Next birthday", next_birthday.isoformat()),
            ("Days to next birthday", (next_birthday - as_at).days),
        ],
    )


def instant(raw):
    ts = raw.strip()
    if not ts:
        return datetime.now().astimezone()
    try:
        dt = datetime.fromisoformat(ts)
    except ValueError:
        raise ValueError("Enter an ISO date or date-time with an optional UTC offset.") from None
    return dt.astimezone() if dt.tzinfo is None else dt


def relative(v):
    target, now = instant(v.text("target")), instant(v.text("base"))
    seconds = (target.astimezone(timezone.utc) - now.astimezone(timezone.utc)).total_seconds()
    amount = abs(seconds)
    units = [
        ("year", 31556952),
        ("month", 2629746),
        ("week", 604800),
        ("day", 86400),
        ("hour", 3600),
        ("minute", 60),
        ("second", 1),
    ]
    name, scale = next(((n, s) for n, s in units if amount >= s), ("second", 1))
    count = round(amount / scale)
    phrase = f"{count} {name}" + ("" if count == 1 else "s")
    return {
        "text": "now" if count == 0 else ("in " + phrase if seconds > 0 else phrase + " ago"),
        **table(
            ["Measure", "Value"],
            [
                ("Signed seconds", round(seconds, 3)),
                ("Target (UTC)", target.astimezone(timezone.utc).isoformat()),
            ],
        ),
    }


UNIT_SECONDS = {"d": 86400, "h": 3600, "m": 60, "s": 1, "ms": Decimal(".001")}
DURATION_TOKEN = re.compile(r"(\d+(?:\.\d+)?)\s*(ms|[dhms])", re.I)


def duration(text):
    raw = text.strip()
    if len(raw) > 150 or not raw:
        raise ValueError("Enter a duration such as 1h 30m, 02:20:00 or PT45M.")
    if raw[:1] in "+-":
        return (-1 if raw[0] == "-" else 1) * duration(raw[1:])
    if ":" in raw:
        m = re.fullmatch(r"(?:(\d+):)?(\d+):([0-5]\d(?:\.\d+)?)", raw)
        if not m or (m[1] and int(m[2]) >= 60):
            raise ValueError("Use H:MM:SS or MM:SS with minutes and seconds in range.")
        return Decimal(m[1] or 0) * 3600 + Decimal(m[2]) * 60 + Decimal(m[3])
    if raw.upper().startswith("P"):
        m = re.fullmatch(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?", raw, re.I)
        if not m or not any(m.groups()) or raw.upper().endswith("T"):
            raise ValueError("Use an ISO day, hour, minute or second duration.")
        return sum(Decimal(x or 0) * scale for x, scale in zip(m.groups(), (86400, 3600, 60, 1)))
    if re.fullmatch(r"\d+(?:\.\d+)?", raw):
        return Decimal(raw)
    total = Decimal(0)
    pos = 0
    for m in DURATION_TOKEN.finditer(raw):
        if raw[pos : m.start()].strip():
            raise ValueError("Unrecognized duration unit.")
        total += Decimal(m[1]) * UNIT_SECONDS[m[2].lower()]
        pos = m.end()
    if not pos or raw[pos:].strip():
        raise ValueError("Use duration units d, h, m, s or ms.")
    return total


def duration_report(seconds):
    if abs(seconds) > 10**15:
        raise ValueError("Use durations up to 1 quadrillion seconds.")
    sign = "-" if seconds < 0 else ""
    value = abs(seconds)
    hours, rem = divmod(int(value), 3600)
    minutes, whole = divmod(rem, 60)
    sec = Decimal(whole) + (value - int(value))
    txt = format(sec, "f")
    if "." in txt:
        txt = txt.rstrip("0").rstrip(".")
    clock = sign + f"{hours}:{minutes:02}:" + ("0" if sec < 10 else "") + txt
    days, hh = divmod(hours, 24)
    iso = sign + "P" + (f"{days}D" if days else "")
    time_part = (
        (f"{hh}H" if hh else "")
        + (f"{minutes}M" if minutes else "")
        + (f"{txt}S" if sec or (not days and not hh and not minutes) else "")
    )
    iso += "T" + time_part if time_part else ""
    return table(
        ["Representation", "Value"],
        [
            ("Clock", clock),
            ("ISO 8601", iso),
            (
                "Seconds",
                str(seconds.normalize()) if abs(seconds) < 1 and seconds != 0 else format(seconds, "f"),
            ),
        ],
    )


def duration_sum(v):
    raw = v.text().strip()
    chunks = re.findall(r"[+-]?\s*[^+-]+", raw)
    if not chunks or "".join(chunks) != raw:
        raise ValueError("Separate durations with + or −.")
    return duration_report(sum(duration(re.sub(r"^([+-])\s+", r"\1", chunk.strip())) for chunk in chunks))


DATES = [
    f("start", "Start date", "date", "2025-01-01"),
    f("end", "End date (blank for today)", "date", "2025-02-01"),
]
TOOLS = [
    Tool(
        "date-difference",
        "Date Difference",
        difference,
        DATES,
        "Calculate difference",
        "Intervals include the earlier date and exclude the later date.",
    ),
    Tool(
        "working-days",
        "Working Days Calculator",
        working,
        [
            *DATES,
            area("Holiday dates (optional)", "", "holidays"),
            choice("include", "Date range", ["Exclude later date", "Include both dates"]),
        ],
        "Count working days",
        "Saturday and Sunday are weekend days.",
    ),
    Tool(
        "add-days",
        "Add / Subtract Days",
        add_days,
        [
            f("start", "Starting date (blank for today)", "date"),
            number("days", "Days to add (negative to subtract)", 7),
            choice("kind", "Count", ["Calendar days", "Working days"]),
            area("Holiday dates (optional)", "", "holidays"),
        ],
        "Calculate date",
    ),
    Tool("week-number", "Week Number", week, [f("date", "Date (blank for today)", "date")], "Find ISO week"),
    Tool(
        "age-calculator",
        "Age Calculator",
        age,
        [
            f("birth", "Date of birth", "date", "2000-01-01"),
            f("date", "Age on date (blank for today)", "date"),
        ],
        "Calculate age",
        "February 29 birthdays use February 28 in shorter years.",
    ),
    Tool(
        "relative-time",
        "Relative Time",
        relative,
        [
            f("target", "Target date or timestamp", default="2025-01-10T08:00:00Z"),
            f("base", "Reference timestamp (blank for now)"),
        ],
        "Calculate relative time",
    ),
    Tool(
        "time-calculator",
        "Time Calculator",
        lambda v: duration_report(
            duration(v.text("a")) + (1 if v.text("op") == "Add" else -1) * duration(v.text("b"))
        ),
        [
            f("a", "First duration", default="1:30:00"),
            choice("op", "Operation", ["Add", "Subtract"]),
            f("b", "Second duration", default="0:45:00"),
        ],
        "Calculate time",
    ),
    Tool(
        "duration-calculator",
        "Duration Calculator",
        duration_sum,
        [f("input", "Duration expression", default="1h 30m + 2:20:00")],
        "Calculate duration",
    ),
    Tool("countdown-timer", "Countdown", None, [], "Start countdown"),
    Tool("stopwatch", "Stopwatch", None, [], "Start"),
    Tool("timer", "Countdown Timer", None, [], "Start timer"),
    Tool("pomodoro-timer", "Pomodoro Timer", None, [], "Start focus session"),
]
