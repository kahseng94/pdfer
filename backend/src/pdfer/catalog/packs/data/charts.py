"""Portable SVG charts drawn from the CSV records and columns selected by the user."""

import math
from collections import OrderedDict
from xml.etree import ElementTree as ET

from pdfer.developer.model import Download, Tool, choice, field_spec as f

from .columns import CSV_FIELDS, column, dataset, list_names

COLORS = ("#23675b", "#ae632e", "#4778a5", "#885b90", "#657f38", "#ab4d5c", "#4d858c", "#817453")
WIDTH = 900
HEIGHT = 490
LEFT, RIGHT, TOP, BOTTOM = 92, 876, 82, 402


def xml_text(value):
    return "".join(
        c
        if c in "\n\r\t"
        or (32 <= ord(c) <= 0xD7FF or 0xE000 <= ord(c) <= 0xFFFD or 0x10000 <= ord(c) <= 0x10FFFF)
        else "�"
        for c in str(value)
    )


def node(parent, tag, **attrs):
    return ET.SubElement(parent, tag, {k.replace("_", "-"): str(v) for k, v in attrs.items()})


def label(parent, x, y, text, *, anchor="start", size=13, **attrs):
    el = node(
        parent,
        "text",
        x=round(x, 2),
        y=round(y, 2),
        text_anchor=anchor,
        font_size=size,
        fill="#263934",
        **attrs,
    )
    el.text = xml_text(text)
    return el


def tooltip(mark, text):
    node(mark, "title").text = xml_text(text)


def short(s, n=18):
    return s if len(s) <= n else s[: n - 1] + "…"


def num(raw, name, row):
    try:
        val = float(raw.strip())
    except ValueError:
        raise ValueError(f"Record {row}, column {name!r} contains a nonnumeric value.") from None
    if not math.isfinite(val) or abs(val) > 1e100:
        raise ValueError(f"Use finite chart values within ±1e100 in {name}.")
    return val


def numeric_column(raw):
    try:
        return math.isfinite(float(raw.strip()))
    except ValueError:
        return False


def extent(seq, zero=False):
    low, high = min(seq), max(seq)
    if zero:
        low, high = min(0, low), max(0, high)
    if low == high:
        delta = abs(low) * 0.1 or 1
        return low - delta, high + delta
    return low, high


def fmt(n):
    return f"{n:.5g}"


def y_axis(svg, low, high, title):
    y = lambda n: BOTTOM - (n - low) / (high - low) * (BOTTOM - TOP)
    for i in range(6):
        value = low + (high - low) * i / 5
        pos = y(value)
        node(svg, "line", x1=LEFT, x2=RIGHT, y1=pos, y2=pos, stroke="#d4dfda")
        label(svg, LEFT - 10, pos + 4, fmt(value), anchor="end")
    label(
        svg,
        22,
        (BOTTOM + TOP) / 2,
        short(title, 36),
        anchor="middle",
        transform=f"rotate(-90 22 {(BOTTOM + TOP) / 2})",
    )
    return y


def x_axis(svg, labels, at, title):
    step = max(1, math.ceil(len(labels) / 9))
    for i in range(0, len(labels), step):
        mark = label(svg, at(i), BOTTOM + 23, short(str(labels[i]), 12), anchor="middle", size=12)
        tooltip(mark, str(labels[i]))
    label(svg, (LEFT + RIGHT) / 2, BOTTOM + 61, short(title, 65), anchor="middle")


def graph_base(title):
    root = ET.Element(
        "svg",
        {
            "xmlns": "http://www.w3.org/2000/svg",
            "width": str(WIDTH),
            "height": str(HEIGHT),
            "viewBox": f"0 0 {WIDTH} {HEIGHT}",
            "role": "img",
            "aria-labelledby": "chart-title",
            "font-family": "sans-serif",
        },
    )
    ET.SubElement(root, "title", {"id": "chart-title"}).text = xml_text(title)
    node(root, "rect", x=0, y=0, width=WIDTH, height=HEIGHT, fill="#ffffff")
    label(root, LEFT, 35, short(title, 72), size=23, font_weight="600")
    return root


def legend(svg, headings):
    gap = (RIGHT - LEFT) / max(1, len(headings))
    for i, h in enumerate(headings):
        x = LEFT + i * gap
        node(svg, "rect", x=x, y=53, width=12, height=12, fill=COLORS[i % len(COLORS)])
        tooltip(label(svg, x + 18, 64, short(h, max(5, int((gap - 22) / 8))), size=12), h)


def pie(svg, records):
    groups = OrderedDict()
    for lab, val in records:
        if val < 0:
            raise ValueError("Pie charts need nonnegative values.")
        groups[lab] = groups.get(lab, 0) + val
    slices = [(k, v) for k, v in groups.items() if v > 0]
    total = sum(v for _, v in slices)
    if not slices:
        raise ValueError("At least one pie slice must be positive.")
    if len(slices) > 22:
        raise ValueError("A pie chart supports at most 22 distinct positive categories.")
    cx, cy, r = 255, 253, 153
    angle = -math.pi / 2
    for index, (lab, val) in enumerate(slices):
        color = COLORS[index % len(COLORS)]
        fraction = val / total
        end = angle + 2 * math.pi * fraction
        if len(slices) == 1:
            mark = node(svg, "circle", cx=cx, cy=cy, r=r, fill=color)
        else:
            startx, starty = cx + r * math.cos(angle), cy + r * math.sin(angle)
            endx, endy = cx + r * math.cos(end), cy + r * math.sin(end)
            path = f"M {cx} {cy} L {startx:.3f} {starty:.3f} A {r} {r} 0 {int(fraction > 0.5)} 1 {endx:.3f} {endy:.3f} Z"
            mark = node(svg, "path", d=path, fill=color, stroke="white", stroke_width=1)
        tooltip(mark, f"{lab}: {fmt(val)} ({fraction:.1%})")
        ypos = 94 + index * max(15, min(24, 340 / len(slices)))
        node(svg, "rect", x=463, y=ypos - 10, width=12, height=12, fill=color)
        tooltip(label(svg, 484, ypos, short(lab, 32), size=13), lab)
        label(svg, 860, ypos, f"{fraction:.1%}", anchor="end")
        angle = end


def histogram(svg, values, bins, name):
    low, high = extent(values)
    n = bins or max(1, min(60, math.ceil(math.sqrt(len(values)))))
    width = (high - low) / n
    if width == 0:
        n, width = 1, high - low
    counts = [0] * n
    for val in values:
        counts[min(n - 1, max(0, int((val - low) / width)))] += 1
    y = y_axis(svg, 0, max(counts), "Frequency")
    step = (RIGHT - LEFT) / n
    for i, count in enumerate(counts):
        mark = node(
            svg,
            "rect",
            x=LEFT + step * i + 0.5,
            y=y(count),
            width=max(0.1, step - 1),
            height=BOTTOM - y(count),
            fill=COLORS[0],
        )
        tooltip(mark, f"{fmt(low + i * width)} to {fmt(low + (i + 1) * width)}: {count}")
    x_axis(svg, [fmt(low + i * width) for i in range(n + 1)], lambda i: LEFT + step * i, name)


def chart(v):
    head, rows, _, stem = dataset(v)
    if not rows:
        raise ValueError("Add at least one data row.")
    kind = v.text("kind")
    numeric = [
        i
        for i in range(len(head))
        if any(r[i].strip() for r in rows) and all(not r[i].strip() or numeric_column(r[i]) for r in rows)
    ]
    if not numeric:
        raise ValueError("A chart needs at least one numeric column.")
    x = column(head, v.text("x")) if v.text("x").strip() else numeric[0] if kind == "Scatter" else 0
    names = list_names(v.text("y"))
    if names:
        ys = [column(head, n) for n in names]
    else:
        ys = [next((i for i in numeric if i != x), numeric[0])]
    if len(set(ys)) != len(ys) or len(ys) > 8:
        raise ValueError("Choose 1–8 different Y columns.")
    if kind in ("Pie", "Histogram") and len(ys) != 1:
        raise ValueError("Choose one value column for this chart.")
    headings = [head[i] for i in ys]
    title = v.text("title").strip() or (
        "Distribution of " + headings[0] if kind == "Histogram" else ", ".join(headings) + " by " + head[x]
    )
    svg = graph_base(title)
    values = [[num(r[i], head[i], n) if r[i].strip() else None for i in ys] for n, r in enumerate(rows, 2)]
    all_values = [n for r in values for n in r if n is not None]
    if not all_values:
        raise ValueError("The selected value columns contain no numbers.")
    if kind == "Pie":
        pie(svg, [(row[x], val[0]) for row, val in zip(rows, values) if val[0] is not None])
    elif kind == "Histogram":
        histogram(svg, all_values, v.number("bins", 0, 100, integer=True), headings[0])
    elif kind == "Scatter":
        points = [
            (num(r[x], head[x], i), series)
            for i, (r, series) in enumerate(zip(rows, values), 2)
            if r[x].strip() and any(n is not None for n in series)
        ]
        if not points:
            raise ValueError("No rows contain both an X and a Y coordinate.")
        if len(points) * len(ys) > 15000:
            raise ValueError("Use up to 15,000 points in a scatter plot.")
        lowx, highx = extent([xval for xval, _ in points])
        lowy, highy = extent([v for _, s in points for v in s if v is not None])
        y = y_axis(svg, lowy, highy, ", ".join(headings))
        legend(svg, headings)
        xpos = lambda n: LEFT + (n - lowx) / (highx - lowx) * (RIGHT - LEFT)
        ticks = [lowx + (highx - lowx) * i / 5 for i in range(6)]
        x_axis(svg, [fmt(t) for t in ticks], lambda i: xpos(ticks[i]), head[x])
        for xx, series in points:
            for j, yy in enumerate(series):
                if yy is not None:
                    tooltip(
                        node(svg, "circle", cx=xpos(xx), cy=y(yy), r=3.3, fill=COLORS[j], opacity=0.85),
                        f"{headings[j]} · {fmt(xx)}, {fmt(yy)}",
                    )
    else:
        records = [(r[x], s) for r, s in zip(rows, values)]
        if v.text("grouping") != "Use each row":
            grouped = OrderedDict()
            for cat, series in records:
                sums, counts = grouped.setdefault(cat, ([0.0] * len(ys), [0] * len(ys)))
                for j, n in enumerate(series):
                    if n is not None:
                        sums[j] += n
                        counts[j] += 1
            records = [
                (
                    cat,
                    [
                        val / (n if v.text("grouping") == "Mean per label" else 1) if n else None
                        for val, n in zip(sums, counts)
                    ],
                )
                for cat, (sums, counts) in grouped.items()
            ]
        if len(records) * len(ys) > (1200 if kind == "Bar" else 15000):
            raise ValueError("Use fewer rows or group by label for a legible chart.")
        low, high = extent([n for _, s in records for n in s if n is not None], zero=kind == "Bar")
        y = y_axis(svg, low, high, ", ".join(headings))
        legend(svg, headings)
        step = (RIGHT - LEFT) / len(records)
        xpos = lambda i: LEFT + step * (i + 0.5)
        x_axis(svg, [cat for cat, _ in records], xpos, head[x])
        for j, name in enumerate(headings):
            stroke = []
            for i, (cat, series) in enumerate(records):
                val = series[j]
                if val is None:
                    if stroke:
                        node(
                            svg,
                            "polyline",
                            points=" ".join(stroke),
                            fill="none",
                            stroke=COLORS[j],
                            stroke_width=2,
                        )
                        stroke = []
                    continue
                if kind == "Bar":
                    w = step * 0.82 / len(ys)
                    top = min(y(0), y(val))
                    mark = node(
                        svg,
                        "rect",
                        x=xpos(i) - step * 0.41 + j * w,
                        y=top,
                        width=w,
                        height=max(0, abs(y(0) - y(val))),
                        fill=COLORS[j],
                    )
                else:
                    stroke.append(f"{xpos(i):.3f},{y(val):.3f}")
                    mark = node(svg, "circle", cx=xpos(i), cy=y(val), r=2.5, fill=COLORS[j])
                tooltip(mark, f"{cat} · {name}: {fmt(val)}")
            if stroke:
                node(svg, "polyline", points=" ".join(stroke), fill="none", stroke=COLORS[j], stroke_width=2)
    return Download(
        stem + "-" + kind.lower() + ".svg",
        ET.tostring(svg, encoding="utf-8", xml_declaration=True),
        "image/svg+xml",
    )


CHART_TOOL = Tool(
    "csv-chart",
    "CSV Charts",
    chart,
    [
        *CSV_FIELDS,
        choice("kind", "Chart", ["Bar", "Line", "Histogram", "Scatter", "Pie"]),
        f("x", "X or label column (auto if empty)"),
        f("y", "Y column names, comma-separated (auto if empty)"),
        choice("grouping", "Bar and line labels", ["Use each row", "Sum per label", "Mean per label"]),
        f("bins", "Histogram bins (0 for automatic)", "number", 0),
        f("title", "Chart title (optional)"),
    ],
    "Build chart",
)
