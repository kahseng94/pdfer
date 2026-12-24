"""JSON inspection, structural conversion and queries."""

import csv
import io
import json
import re

from jsonpath import findall

from ..model import Tool, area, choice, field_spec, parse_json, pretty, table

GROUP = "JSON"
SAMPLE = '{"users":[{"name":"Avery","active":true},{"name":"Sam","active":false}]}'
SOURCE = area("JSON", SAMPLE)
INDENT = choice("indent", "Indentation", ["2 spaces", "4 spaces", "Tab", "Compact"])


def formatted(v):
    if v.text("indent") == "Compact":
        return compact(v.json())
    return json.dumps(
        v.json(), indent={"Tab": "\t", "2 spaces": 2, "4 spaces": 4}[v.text("indent")], ensure_ascii=False
    )


def compact(data):
    return json.dumps(data, separators=(",", ":"), ensure_ascii=False)


def minified(v):
    output = compact(v.json())
    before, after = len(v.text().encode()), len(output.encode())
    return {
        "text": output,
        **table(["Input bytes", "Output bytes", "Bytes saved"], [[before, after, before - after]]),
    }


def valid(v):
    v.json()
    return "Valid JSON."


def studio(v):
    data = v.json()
    how = v.text("operation")
    if how == "Explore":
        return {"tree": data}
    if how == "Validate":
        return "Valid JSON."
    if how in ("CSV", "TSV"):
        rows = data if isinstance(data, list) else [data]
        if any(not isinstance(row, dict) for row in rows):
            raise ValueError("Use an object or an array of objects for a table.")
        keys = list(dict.fromkeys(key for row in rows for key in row))
        out = io.StringIO()
        writer = csv.writer(out, delimiter="," if how == "CSV" else "\t")
        writer.writerow(keys)
        for row in rows:
            writer.writerow(
                [
                    row[key] if isinstance(row.get(key), str) else compact(row[key]) if key in row else ""
                    for key in keys
                ]
            )
        return out.getvalue()
    return compact(data) if how == "Minify" else pretty(data)


def infer(values):
    kinds = {type(v) for v in values}
    if not kinds:
        return {}
    if len(kinds) > 1:
        if kinds <= {int, float}:
            return {"type": "number"}
        return {
            "anyOf": [
                infer([v for v in values if type(v) is typ])
                for typ in sorted(kinds, key=lambda t: t.__name__)
            ]
        }
    kind = next(iter(kinds))
    if kind is list:
        return {"type": "array", "items": infer([item for row in values for item in row])}
    if kind is dict:
        keys = sorted({k for row in values for k in row})
        return {
            "type": "object",
            "properties": {k: infer([r[k] for r in values if k in r]) for k in keys},
            "required": [k for k in keys if all(k in r for r in values)],
        }
    return {
        "type": {str: "string", int: "integer", float: "number", bool: "boolean", type(None): "null"}[kind]
    }


def key_path(parent, key):
    if re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", key):
        return (parent + "." if parent else "") + key
    return parent + "[" + json.dumps(key, ensure_ascii=False) + "]"


def flatten(data):
    out = {}

    def visit(value, path):
        if isinstance(value, dict) and value:
            for key, child in value.items():
                visit(child, key_path(path, key))
        elif isinstance(value, list) and value:
            for index, child in enumerate(value):
                visit(child, f"{path}[{index}]")
        else:
            out[path or "$"] = value

    visit(data, "")
    return out


PART = re.compile(r'(?:(?:^|\.)([A-Za-z_]\w*)|\[(?:(0|[1-9]\d*)|("(?:\\.|[^"\\])*"))\])')


def unflatten(v):
    flat = v.json()
    if not isinstance(flat, dict):
        raise ValueError("Use an object of paths and values.")
    if "$" in flat:
        if len(flat) != 1:
            raise ValueError("A root value cannot also have child paths.")
        return pretty(flat["$"])
    root = {}
    for path, value in flat.items():
        keys, offset = [], 0
        for part in PART.finditer(path):
            if part.start() != offset:
                raise ValueError(f"Invalid path {path!r}.")
            name, index, quoted = part.groups()
            keys.append(int(index) if index is not None else json.loads(quoted) if quoted else name)
            offset = part.end()
        if not keys or offset != len(path):
            raise ValueError(f"Invalid path {path!r}.")
        node = root
        for key in keys:
            if None in node:
                raise ValueError("Overlapping value and child paths.")
            node = node.setdefault(key, {})
        if node:
            raise ValueError("Conflicting paths.")
        node[None] = value

    def build(node):
        if None in node:
            return node[None]
        if any(isinstance(k, int) for k in node):
            if not all(isinstance(k, int) for k in node) or set(node) != set(range(len(node))):
                raise ValueError("Array indices must be contiguous and cannot mix with object keys.")
            return [build(node[i]) for i in range(len(node))]
        return {k: build(val) for k, val in node.items()}

    return pretty(build(root))


def compare(v):
    a, b = v.json(), parse_json(v.text("other"))
    rows = []
    absent = object()

    def visit(left, right, path):
        if len(rows) >= 10000:
            raise ValueError("More than 10,000 differences. Compare smaller documents.")
        if isinstance(left, dict) and isinstance(right, dict):
            for key in sorted(left.keys() | right.keys()):
                visit(left.get(key, absent), right.get(key, absent), key_path(path, key))
        elif isinstance(left, list) and isinstance(right, list):
            for i in range(max(len(left), len(right))):
                visit(
                    left[i] if i < len(left) else absent,
                    right[i] if i < len(right) else absent,
                    f"{path}[{i}]",
                )
        elif left != right or (type(left) is bool) != (type(right) is bool):
            rows.append(
                [
                    path or "$",
                    "Added" if left is absent else "Removed" if right is absent else "Changed",
                    "" if left is absent else compact(left),
                    "" if right is absent else compact(right),
                ]
            )

    visit(a, b, "")
    return {**table(["Path", "Change", "Before", "After"], rows), "text": f"{len(rows)} differences"}


def unescape(v):
    value = v.json()
    if not isinstance(value, str):
        raise ValueError("Enter a quoted JSON string literal.")
    return value


def query(v):
    try:
        return pretty(findall(v.text("path"), v.json()))
    except Exception as exc:
        raise ValueError(f"Invalid JSONPath or JSON: {exc}") from exc


TOOLS = [
    Tool(
        "json-studio",
        "JSON Studio",
        studio,
        [SOURCE, choice("operation", "Operation", ["Explore", "Format", "Minify", "Validate", "CSV", "TSV"])],
    ),
    Tool("json-formatter", "JSON Formatter", formatted, [SOURCE, INDENT], "Format"),
    Tool("json-validator", "JSON Validator", valid, [SOURCE], "Validate"),
    Tool("json-viewer", "JSON Viewer", lambda v: {"tree": v.json()}, [SOURCE], "Explore"),
    Tool(
        "json-schema",
        "JSON Schema Generator",
        lambda v: pretty({"$schema": "https://json-schema.org/draft/2020-12/schema", **infer([v.json()])}),
        [SOURCE],
        "Infer schema",
    ),
    Tool(
        "json-diff",
        "JSON Diff",
        compare,
        [area("Original JSON", '{"count":1}'), area("Revised JSON", '{"count":2}', "other")],
        "Compare",
    ),
    Tool("json-minifier", "JSON Minifier", minified, [SOURCE], "Minify"),
    Tool(
        "json-sort-keys",
        "JSON Sort Keys",
        lambda v: json.dumps(v.json(), sort_keys=True, indent=2, ensure_ascii=False),
        [SOURCE],
        "Sort keys",
    ),
    Tool("json-flatten", "JSON Flatten", lambda v: pretty(flatten(v.json())), [SOURCE], "Flatten"),
    Tool(
        "json-unflatten",
        "JSON Unflatten",
        unflatten,
        [area("Flattened JSON", '{"users[0].name":"Avery"}')],
        "Unflatten",
    ),
    Tool(
        "json-escape",
        "JSON Escape",
        lambda v: json.dumps(v.text(), ensure_ascii=False),
        [area("Text", 'She said "hi".')],
        "Escape",
    ),
    Tool(
        "json-unescape", "JSON Unescape", unescape, [area("JSON string", '"line one\\nline two"')], "Unescape"
    ),
    Tool(
        "json-path",
        "JSONPath Tester",
        query,
        [SOURCE, field_spec("path", "JSONPath", default="$.users[*].name")],
        "Query",
    ),
]
