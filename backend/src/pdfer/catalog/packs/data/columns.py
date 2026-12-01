"""CSV operations preserve source values, quoted records and the chosen delimiter."""

import csv
import io
import json
from pathlib import Path
import re

from pdfer import spreadsheets
from pdfer.developer.model import Download, Tool, area, choice, field_spec as f, upload

SAMPLE = "Name,Region,Quarter,Sales,Target\nAvery,West,1,125,100\nSam,East,2,195,180\nKai,West,3,150,145"
CSV_FIELDS = [
    area("Paste CSV", SAMPLE),
    upload("Or choose a CSV or TSV file", accept=".csv,.tsv,text/csv,text/tab-separated-values"),
    choice("delimiter", "Input delimiter", ["Auto", "Comma", "Semicolon", "Tab", "Pipe"]),
]


def dataset(v):
    file = v.files[0] if v.files else None
    filename = file.name if file else "data.csv"
    data = file.content if file else v.text().encode("utf-8")
    mode = {"Auto": "auto", "Comma": "comma", "Semicolon": "semicolon", "Tab": "tab", "Pipe": "auto"}[
        v.text("delimiter")
    ]
    text, sep, _ = spreadsheets._read_csv(data, filename, mode)
    if v.text("delimiter") == "Pipe":
        sep = "|"
    source = spreadsheets._rows(text, sep, filename)
    header = next(source, [])
    if not header or any(not h.strip() for h in header) or len(set(header)) != len(header):
        raise ValueError("The first row must contain unique, nonempty column names.")
    if len(header) > 4096:
        raise ValueError("Use at most 4,096 columns.")
    rows = []
    for line, row in enumerate(source, 2):
        if not row:
            continue
        if len(row) != len(header):
            raise ValueError(f"Record {line} contains {len(row)} fields; the header contains {len(header)}.")
        if (len(rows) + 1) * len(header) > 2_000_000:
            raise ValueError("Limit the input to two million cells.")
        rows.append(row)
    return header, rows, sep, Path(filename.replace("\\", "/")).stem or "data"


def column(header, spec):
    if spec in header:
        return header.index(spec)
    if spec.strip() in header:
        return header.index(spec.strip())
    by_index = re.fullmatch(r"#([1-9][0-9]*)", spec.strip())
    if by_index and int(by_index[1]) <= len(header):
        return int(by_index[1]) - 1
    raise ValueError(f"Unknown column {spec!r}. Use a header name or a position such as #1.")


def list_names(raw):
    if not raw.strip():
        return []
    if raw.lstrip().startswith("["):
        try:
            result = json.loads(raw)
        except ValueError:
            raise ValueError("Enter a JSON array of column names or a comma-separated list.") from None
        if not isinstance(result, list) or not all(isinstance(c, str) for c in result):
            raise ValueError("Use text column names.")
        return result
    try:
        return next(csv.reader([raw], strict=True, skipinitialspace=True))
    except csv.Error as exc:
        raise ValueError(str(exc)) from exc


def result_csv(header, rows, sep, stem, suffix):
    text = io.StringIO(newline="")
    writer = csv.writer(text, delimiter=sep, lineterminator="\r\n")
    writer.writerow(header)
    writer.writerows(rows)
    ext = "tsv" if sep == "\t" else "csv"
    media = "text/tab-separated-values" if ext == "tsv" else "text/csv"
    return Download(f"{stem}_{suffix}.{ext}", text.getvalue().encode("utf-8"), media + "; charset=utf-8")


def split(v):
    head, rows, sep, stem = dataset(v)
    idx = column(head, v.text("column") or head[0])
    divider = v.text("separator")
    if not divider:
        raise ValueError("Enter the delimiter within the source cells.")
    limit = v.number("limit", 0, 512, integer=True)
    values = [r[idx].split(divider, limit - 1 if limit else -1) for r in rows]
    width = max((len(parts) for parts in values), default=1)
    if width > 512 or (len(head) + width - 1) * max(1, len(rows)) > 2_000_000:
        raise ValueError("Use a smaller maximum number of parts.")
    names = list_names(v.text("names")) or [f"{head[idx]} {i + 1}" for i in range(width)]
    if len(names) < width:
        raise ValueError(f"Specify at least {width} output names, or leave the names field empty.")
    if len(names) > 512 or (len(head) + len(names) - 1) * max(1, len(rows)) > 2_000_000:
        raise ValueError("Too many output columns.")
    headers = head[:idx] + names + head[idx + 1 :]
    if any(not n.strip() for n in headers) or len(headers) != len(set(headers)):
        raise ValueError("Output column names must be unique and nonempty.")
    output = (
        r[:idx] + parts + [""] * (len(names) - len(parts)) + r[idx + 1 :] for r, parts in zip(rows, values)
    )
    return result_csv(headers, output, sep, stem, "split")


def merge(v):
    head, rows, sep, stem = dataset(v)
    cols = [column(head, c) for c in list_names(v.text("columns"))]
    if len(cols) < 2 or len(cols) != len(set(cols)):
        raise ValueError("Select at least two different columns in the order to join.")
    name = v.text("name").strip()
    keep = v.text("originals") == "Keep"
    retain = [i for i in range(len(head)) if keep or i not in cols]
    if not name or name in [head[i] for i in retain]:
        raise ValueError("Choose a new, unique output column name.")
    pos = len(retain) if keep else sum(i < min(cols) for i in retain)
    headers = [head[i] for i in retain]
    headers.insert(pos, name)

    def joined():
        for r in rows:
            parts = [r[i] for i in cols]
            if v.text("blanks") == "Skip empty cells":
                parts = [s for s in parts if s != ""]
            out = [r[i] for i in retain]
            out.insert(pos, v.text("separator").join(parts))
            yield out

    return result_csv(headers, joined(), sep, stem, "merged")


def records(v):
    head, rows, _, stem = dataset(v)
    typed = v.text("types") == "Infer simple values"

    def convert(s):
        if not typed:
            return s
        if s.lower() == "true":
            return True
        if s.lower() == "false":
            return False
        if s == "":
            return None
        if re.fullmatch(r"-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?", s):
            try:
                val = json.loads(s)
                if isinstance(val, int) and abs(val) > 9007199254740991:
                    return s
                if isinstance(val, float) and (
                    not -1.7976931348623157e308 <= val <= 1.7976931348623157e308
                    or len(re.sub(r"\D", "", s.split("e")[0].split("E")[0])) > 15
                ):
                    return s
                return val
            except (ValueError, OverflowError):
                pass
        return s

    result = json.dumps(
        [dict(zip(head, map(convert, r))) for r in rows], ensure_ascii=False, indent=2, allow_nan=False
    )
    if v.text("output") == "JSON file":
        return Download(stem + ".json", result.encode(), "application/json")
    return result


COLUMN_TOOLS = [
    Tool(
        "csv-split-column",
        "Column Splitter",
        split,
        [
            *CSV_FIELDS,
            f("column", "Source column (name or #position)", default="Name"),
            f("separator", "Split on", default=" "),
            f("names", "Output column names (optional)"),
            f("limit", "Maximum parts per row (0 for all)", "number", 0),
        ],
        "Split and download",
    ),
    Tool(
        "csv-merge-columns",
        "Column Merger",
        merge,
        [
            *CSV_FIELDS,
            f("columns", "Columns to join, in order", default="Name,Region"),
            f("name", "New column name", default="Label"),
            f("separator", "Join with", default=" / "),
            choice("originals", "Source columns", ["Replace", "Keep"]),
            choice("blanks", "Blank values", ["Keep empty cells", "Skip empty cells"]),
        ],
        "Merge and download",
    ),
    Tool(
        "csv-to-json",
        "CSV to JSON",
        records,
        [
            *CSV_FIELDS,
            choice("types", "Cell values", ["Keep strings", "Infer simple values"]),
            choice("output", "Output", ["JSON text", "JSON file"]),
        ],
        "Convert to JSON",
    ),
]
