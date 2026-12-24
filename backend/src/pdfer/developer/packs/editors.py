"""Markup minification, text comparisons, regex references and local editor descriptors."""

import difflib
import json
import re
from html.parser import HTMLParser

import tinycss2
from rcssmin import cssmin

from ..model import Tool, area, choice, field_spec as f, parse_json, table

GROUP = "Code editors and patterns"
HTML = area("HTML", "<main><h1>Hello</h1><p>A local preview.</p></main>")
CSS = area("CSS", ".card { color: #245c53; padding: 1rem; }")


class HtmlMinifier(HTMLParser):
    block = frozenset(
        "html head body main div section article header footer h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table thead tbody tfoot tr th td p nav aside".split()
    )

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.parts = []
        self.raw = []
        self.last_block = False
        self.space = ""

    def emit(self, s, block=False):
        if self.space and not (self.last_block and block):
            self.parts.append(" ")
        self.space = ""
        self.parts.append(s)
        self.last_block = block

    def handle_starttag(self, tag, attrs):
        self.emit(self.get_starttag_text(), tag in self.block)
        if tag in ("pre", "code", "textarea", "script", "style"):
            self.raw.append(tag)

    def handle_startendtag(self, tag, attrs):
        self.emit(self.get_starttag_text(), tag in self.block)

    def handle_endtag(self, tag):
        self.emit("</" + tag + ">", tag in self.block)
        if self.raw and self.raw[-1] == tag:
            self.raw.pop()

    def handle_data(self, s):
        if self.raw:
            self.emit(s)
        elif s.isspace():
            self.space = s
        else:
            self.emit(re.sub(r"[ \t\r\n\f]+", " ", s))

    def handle_comment(self, s):
        if self.raw or s.lstrip().startswith(("[if", "<![endif")):
            self.emit("<!--" + s + "-->")

    def handle_decl(self, s):
        self.emit("<!" + s + ">", True)

    def handle_pi(self, s):
        self.emit("<?" + s + ">")

    def handle_entityref(self, s):
        self.emit("&" + s + ";")

    def handle_charref(self, s):
        self.emit("&#" + s + ";")


def html_min(v):
    parser = HtmlMinifier()
    parser.feed(v.text())
    parser.close()
    return "".join(parser.parts).strip()


def css_min(v):
    text = v.text()
    for rule in tinycss2.parse_stylesheet(text, skip_comments=True, skip_whitespace=True):
        if rule.type == "error":
            raise ValueError(f"Invalid CSS at {rule.source_line}:{rule.source_column}: {rule.message}")
    return cssmin(text, keep_bang_comments=True)


def diff(v):
    a, b = v.text(), v.text("other")
    if v.text("mode") == "JSON":
        a, b = (json.dumps(parse_json(s), indent=2, sort_keys=True, ensure_ascii=False) for s in (a, b))
    left, right = a.splitlines(keepends=True), b.splitlines(keepends=True)
    if max(len(left), len(right)) > 20000 or len(a) + len(b) > 2_000_000:
        raise ValueError("Compare up to 20,000 lines per side and 2 million characters total.")
    rows = []
    for tag, i, j, k, l in difflib.SequenceMatcher(a=left, b=right).get_opcodes():
        for n in range(max(j - i, l - k)):
            rows.append(
                [
                    tag,
                    i + n + 1 if i + n < j else "",
                    left[i + n].rstrip("\r\n") if i + n < j else "",
                    k + n + 1 if k + n < l else "",
                    right[k + n].rstrip("\r\n") if k + n < l else "",
                ]
            )
    lines = difflib.unified_diff(
        a.splitlines(), b.splitlines(), fromfile="before", tofile="after", lineterm=""
    )
    return {
        **table(["Change", "Before line", "Before", "After line", "After"], rows),
        "text": "\n".join(lines) or "Identical",
    }


PATTERNS = [
    ("Email", r"[^\s@]+@[^\s@]+\.[^\s@]+", "Find candidate email addresses."),
    ("HTTP URL", r"https?://[^\s<>\x22]+", "Match HTTP and HTTPS links."),
    (
        "ISO date",
        r"\b\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b",
        "Calendar-shaped date. Check actual month lengths separately.",
    ),
    (
        "Time (24-hour)",
        r"\b(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\b",
        "Hours and minutes with optional seconds.",
    ),
    (
        "Hex color",
        r"#(?:[\da-fA-F]{8}|[\da-fA-F]{6}|[\da-fA-F]{4}|[\da-fA-F]{3})\b",
        "Short or long CSS hexadecimal color.",
    ),
    ("UUID", r"\b[\da-fA-F]{8}-(?:[\da-fA-F]{4}-){3}[\da-fA-F]{12}\b", "Hyphenated UUID."),
    ("Integer", r"^[+-]?\d+$", "A signed or unsigned whole number."),
    ("Slug", r"^[a-z0-9]+(?:-[a-z0-9]+)*$", "Lowercase URL slug."),
    (
        "IPv4",
        r"\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b",
        "Four decimal IPv4 octets.",
    ),
    ("Named capture", r"(?<name>[A-Za-z]+):\s*(?<value>\d+)", "Named key and numeric value."),
    ("Trailing whitespace", r"[ \t]+$", "Use the m flag for multiple lines."),
    ("Hashtag", r"#[\p{L}\p{N}_]+", "Use the Unicode u flag."),
]
REGEX = [
    f("pattern", "Regular expression", default=r"(\w+)=(\d+)"),
    f("flags", "JavaScript flags", default="g"),
    area("Text", "x=10 y=20"),
]
TOOLS = [
    Tool(
        "html-formatter",
        "HTML Formatter",
        None,
        [HTML, choice("indent", "Indentation", ["2", "4"])],
        "Format HTML",
    ),
    Tool("html-minifier", "HTML Minifier", html_min, [HTML], "Minify HTML"),
    Tool(
        "css-formatter",
        "CSS Formatter",
        None,
        [CSS, choice("indent", "Indentation", ["2", "4"])],
        "Format CSS",
    ),
    Tool("css-minifier", "CSS Minifier", css_min, [CSS], "Minify CSS"),
    Tool("css-playground", "CSS Playground", None, [], "Preview"),
    Tool("html-playground", "HTML / CSS / JS Playground", None, [], "Run preview"),
    Tool(
        "javascript-playground",
        "JavaScript Playground",
        None,
        [area("JavaScript", 'console.log("Hello");\n[1, 2, 3].map(n => n * 2)')],
        "Run JavaScript",
        "Runs in an isolated local interpreter with a console and no network or file access.",
    ),
    Tool(
        "regex-tester",
        "Regex Tester",
        None,
        [*REGEX, f("replacement", "Replacement", default="$1: $2")],
        "Test expression",
        live=True,
    ),
    Tool(
        "regex-library",
        "Regex Patterns",
        lambda v: table(
            ["Pattern", "Expression", "Use"], [p for p in PATTERNS if v.text().lower() in " ".join(p).lower()]
        ),
        [f("input", "Find a pattern")],
        "Find patterns",
    ),
    Tool("regex-escape", "Regex Escape", None, [area("Literal text", "price (USD) + tax")], "Escape"),
    Tool(
        "regex-splitter",
        "Regex Splitter",
        None,
        [
            f("pattern", "Separator regex", default=r"[\s,]+"),
            f("flags", "Flags", default="u"),
            area("Text", "one, two three"),
        ],
        "Split",
    ),
    Tool(
        "regex-match-extractor",
        "Regex Match Extractor",
        None,
        [*REGEX, f("capture", "Capture index or name", default="0")],
        "Extract matches",
    ),
    Tool(
        "diff-checker",
        "Diff Checker",
        diff,
        [
            area("Before", "line one\nline two"),
            area("After", "line one\nline three", "other"),
            choice("mode", "Compare as", ["Text or code", "JSON"]),
        ],
        "Compare",
    ),
]
