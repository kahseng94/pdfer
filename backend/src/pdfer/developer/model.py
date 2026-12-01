"""Form definitions and response values shared by the developer tools."""

import base64
import json
import math
from dataclasses import dataclass, field
from collections.abc import Callable
from typing import Any


def pretty(value):
    return json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False)


def parse_json(text):
    def invalid(value):
        raise ValueError(f"{value} is not a JSON number.")

    try:
        return json.loads(text, parse_constant=invalid)
    except json.JSONDecodeError as exc:
        raise ValueError(f"{exc.msg} at line {exc.lineno}, column {exc.colno}.") from None


def field_spec(key, label, kind="text", default="", *, options=(), accept="", hint=""):
    return {
        "key": key,
        "label": label,
        "kind": kind,
        "default": str(default),
        "options": list(options),
        "accept": accept,
        "hint": hint,
    }


def area(label="Input", default="", key="input"):
    return field_spec(key, label, "textarea", default)


def choice(key, label, options, default=None):
    return field_spec(key, label, "select", options[0] if default is None else default, options=options)


def upload(label="File", *, multiple=False, accept="", key="file"):
    return field_spec(key, label, "files" if multiple else "file", accept=accept)


@dataclass
class FileInput:
    name: str
    content: bytes
    media: str = "application/octet-stream"


@dataclass
class Inputs:
    values: dict[str, str]
    files: list[FileInput] = field(default_factory=list)

    def text(self, key="input"):
        return self.values.get(key, "")

    def number(self, key, low=None, high=None, *, integer=False):
        try:
            n = int(self.text(key)) if integer else float(self.text(key))
        except ValueError:
            raise ValueError(f"Enter a valid number for {key}.") from None
        if not math.isfinite(n) or (low is not None and n < low) or (high is not None and n > high):
            raise ValueError(f"{key} is outside the supported range.")
        return n

    def json(self, key="input"):
        return parse_json(self.text(key))

    def file(self):
        if not self.files:
            raise ValueError("Choose a file first.")
        return self.files[0]

    def bytes(self, key="input"):
        return self.files[0].content if self.files else self.text(key).encode("utf-8")


@dataclass
class Download:
    name: str
    data: bytes
    media: str


@dataclass
class Tool:
    slug: str
    name: str
    run: Callable[[Inputs], Any] | None
    fields: list[dict] = field(default_factory=lambda: [area()])
    action: str = "Run"
    hint: str = ""
    live: bool = False
    refresh: int = 0

    def describe(self, group):
        return {
            "id": self.slug,
            "name": self.name,
            "group": group,
            "fields": self.fields,
            "action": self.action,
            "hint": self.hint,
            "live": self.live,
            "refresh": self.refresh,
        }

    def inputs(self, values, files=()):
        merged = {f["key"]: f["default"] for f in self.fields}
        for f in self.fields:
            if f["key"] in values:
                value = values[f["key"]]
                if not isinstance(value, str):
                    raise ValueError(f"Enter text for {f['label']}.")
                if f["kind"] == "select" and value not in f["options"]:
                    raise ValueError(f"Choose a listed option for {f['label']}.")
                merged[f["key"]] = value
        return Inputs(merged, list(files))


def table(columns, rows):
    return {"columns": list(columns), "rows": [list(row) for row in rows]}


def data_uri(media, data):
    return "data:" + media + ";base64," + base64.b64encode(data).decode("ascii")
