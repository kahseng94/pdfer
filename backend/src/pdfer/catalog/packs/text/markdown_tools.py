"""Markdown conversions and structure extraction using a CommonMark token stream."""

import codecs
import re
import unicodedata
from html import escape
from pathlib import Path
from urllib.parse import quote, urlsplit

from bs4 import BeautifulSoup, Comment
from markdown_it import MarkdownIt
from markdownify import markdownify

from pdfer.developer.model import Download, Tool, area, choice, field_spec as f, table, upload

SAMPLE = "# Field notes\n\n## First site\n\nRead the [report](https://example.test/report) for **details**."
MD = area("Markdown", SAMPLE)
MD_FILE = upload("Or choose a Markdown file", accept=".md,.markdown,.mdown,.mkd,text/markdown")
HTML_FILE = upload("Or choose an HTML file", accept=".html,.htm,text/html")


def source(v):
    if not v.files:
        return v.text()
    data = v.file().content
    if len(data) > 8 * 1024 * 1024:
        raise ValueError("Choose a document of up to 8 MiB.")
    if data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        text = data.decode("utf-16")
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252")
    if "\0" in text:
        raise ValueError("Choose a text document.")
    return text


def filename(v, suffix):
    stem = Path(v.file().name.replace("\\", "/")).stem if v.files else "document"
    return (stem.strip(". ") or "document") + suffix


def parser(raw=False):
    return MarkdownIt("commonmark", {"html": raw, "typographer": False, "linkify": False}).enable(
        ["table", "strikethrough"]
    )


def safe_address(value, *, image=False):
    if any(ord(c) < 32 or ord(c) == 127 for c in value):
        return False
    try:
        scheme = urlsplit(value).scheme.lower()
    except ValueError:
        return False
    return scheme in (("", "http", "https") if image else ("", "http", "https", "mailto", "tel"))


def to_html(v):
    fragment = parser().render(source(v))
    dom = BeautifulSoup(fragment, "html.parser")
    for a in dom.find_all("a"):
        if not safe_address(a.get("href", "")):
            a.attrs.pop("href", None)
    include = v.text("images") == "Keep image references"
    for image in dom.find_all("img"):
        if not include or not safe_address(image.get("src", ""), image=True):
            image.replace_with(image.get("alt", ""))
    content = dom.decode(formatter="minimal")
    if v.text("output") == "HTML fragment":
        return content
    title = dom.find("h1").get_text(" ", strip=True) if dom.find("h1") else "Markdown document"
    policy = (
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; img-src "
        + ("https: http:" if include else "'none'")
    )
    html = (
        '<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        '<meta http-equiv="Content-Security-Policy" content="'
        + escape(policy, quote=True)
        + '"><title>'
        + escape(title)
        + "</title>"
        "<style>body{font:16px/1.55 system-ui,sans-serif;max-width:72ch;padding:1.5rem;margin:auto}table{border-collapse:collapse}"
        "th,td{border:1px solid #bbb;padding:.35em .55em}pre{white-space:pre-wrap}img{max-width:100%}</style></head><body>\n"
        + content
        + "</body></html>\n"
    )
    return Download(filename(v, ".html"), html.encode(), "text/html; charset=utf-8")


def to_markdown(v):
    soup = BeautifulSoup(source(v), "html.parser")
    for tag in list(
        soup.find_all(
            [
                "script",
                "style",
                "link",
                "head",
                "iframe",
                "frame",
                "object",
                "embed",
                "form",
                "button",
                "input",
                "textarea",
                "select",
                "meta",
                "base",
                "svg",
                "math",
                "template",
                "noscript",
            ]
        )
    ):
        if tag.parent is not None:
            tag.decompose()
    for comment in soup.find_all(string=lambda s: isinstance(s, Comment)):
        comment.extract()
    for tag in soup.find_all(True):
        keep = {}
        for name in ("href", "src", "alt", "title", "start", "rowspan", "colspan"):
            value = tag.get(name)
            if not isinstance(value, str):
                continue
            if name in ("href", "src"):
                if not safe_address(value, image=name == "src"):
                    continue
                # Preserve a destination containing spaces or parentheses as one Markdown link.
                value = quote(value, safe=":/?#[]@!$&'*+,;=%~.-_")
            keep[name] = value
        tag.attrs = keep
    text = markdownify(
        str(soup), heading_style="ATX", bullets="-", strip=["html", "body"], escape_misc=True
    ).strip()
    return (
        Download(filename(v, ".md"), (text + "\n").encode(), "text/markdown; charset=utf-8")
        if v.text("output") == "Markdown file"
        else text
    )


def inline_text(token):
    children = token.children or []
    out = []
    for child in children:
        if child.type in ("text", "code_inline"):
            out.append(child.content)
        elif child.type in ("softbreak", "hardbreak"):
            out.append(" ")
        elif child.type == "image":
            out.append(inline_text(child) or child.content)
    return "".join(out)


def slug(text):
    return "".join(
        c
        for c in text.lower()
        if c in " -" or unicodedata.category(c)[0] in "LMN" or unicodedata.category(c) == "Pc"
    ).replace(" ", "-")


def toc(v):
    minimum = v.number("min", 1, 6, integer=True)
    maximum = v.number("max", minimum, 6, integer=True)
    tokens = parser().parse(source(v))
    headings = []
    used = set()
    for index, t in enumerate(tokens):
        if t.type != "heading_open":
            continue
        level = int(t.tag[1:])
        title = inline_text(tokens[index + 1]).strip()
        if not title:
            continue
        original = slug(title)
        anchor = original
        count = 0
        while anchor in used:
            count += 1
            anchor = f"{original}-{count}"
        used.add(anchor)
        if minimum <= level <= maximum:
            headings.append((level, title, anchor))
    if not headings:
        return "No headings in the selected level range."
    start = min(h[0] for h in headings)

    def literal(s):
        return s.replace("\\", "\\\\").replace("[", r"\[").replace("]", r"\]")

    return "\n".join(
        "  " * (level - start) + "- [" + literal(title) + "](#" + anchor + ")"
        for level, title, anchor in headings
    )


def links(v):
    env = {}
    tokens = parser(True).parse(source(v), env)
    rows = []
    wanted = v.text("kind")

    def add(kind, label, href, title=""):
        if wanted == "All" or wanted == kind:
            item = [kind, label, href, title]
            if v.text("duplicates") == "Keep all" or tuple(item) not in seen:
                rows.append(item)
                seen.add(tuple(item))

    seen = set()

    def html_links(raw):
        markup = BeautifulSoup(raw, "html.parser")
        for tag in markup.find_all(["a", "img"]):
            key = "src" if tag.name == "img" else "href"
            if isinstance(tag.get(key), str):
                add(
                    "Images" if tag.name == "img" else "Links",
                    tag.get("alt", "") if tag.name == "img" else tag.get_text(" ", strip=True),
                    tag[key],
                    tag.get("title", ""),
                )

    for token in tokens:
        if token.type == "html_block":
            html_links(token.content)
        if token.type != "inline":
            continue
        children = token.children or []
        inside_link = False
        for i, child in enumerate(children):
            if child.type == "link_open":
                inside_link = True
                label = []
                for other in children[i + 1 :]:
                    if other.type == "link_close":
                        break
                    if other.type in ("text", "code_inline", "image"):
                        label.append(other.content)
                add("Links", "".join(label), child.attrGet("href") or "", child.attrGet("title") or "")
            elif child.type == "link_close":
                inside_link = False
            elif child.type == "text" and not inside_link:
                # GFM recognizes bare web addresses and emails outside code spans.
                for match in re.finditer(
                    r"(?<![\w@/])(?:https?://|www\.)[^\s<>\"']+|(?<![\w.@])[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b",
                    child.content,
                    re.IGNORECASE,
                ):
                    target = match[0].rstrip(".,:;!?")
                    while target.endswith(")") and target.count(")") > target.count("("):
                        target = target[:-1]
                    dest = (
                        "http://" + target
                        if target.lower().startswith("www.")
                        else "mailto:" + target
                        if "://" not in target
                        else target
                    )
                    add("Links", target, dest)
            elif child.type == "image":
                add(
                    "Images",
                    inline_text(child) or child.content,
                    child.attrGet("src") or "",
                    child.attrGet("title") or "",
                )
            elif child.type == "html_inline":
                html_links(child.content)
    for name, ref in env.get("references", {}).items():
        add("References", name, ref["href"], ref.get("title", ""))
    for ref in env.get("duplicate_refs", []):
        add("References", ref.get("label", ""), ref["href"], ref.get("title", ""))
    return table(["Kind", "Label", "Destination", "Title"], rows)


MARKDOWN_TOOLS = [
    Tool(
        "markdown-to-html",
        "Markdown to HTML",
        to_html,
        [
            MD,
            MD_FILE,
            choice("images", "Images", ["Use descriptions", "Keep image references"]),
            choice("output", "Output", ["HTML fragment", "Standalone HTML file"]),
        ],
        "Convert Markdown",
    ),
    Tool(
        "html-to-markdown",
        "HTML to Markdown",
        to_markdown,
        [
            area("HTML", "<h1>Field notes</h1><p>Read the <strong>report</strong>.</p>"),
            HTML_FILE,
            choice("output", "Output", ["Markdown text", "Markdown file"]),
        ],
        "Convert HTML",
    ),
    Tool(
        "markdown-toc",
        "Markdown TOC Generator",
        toc,
        [
            MD,
            MD_FILE,
            f("min", "Minimum heading level", "number", 1),
            f("max", "Maximum heading level", "number", 6),
        ],
        "Generate contents",
    ),
    Tool(
        "markdown-link-extractor",
        "Markdown Link Extractor",
        links,
        [
            MD,
            MD_FILE,
            choice("kind", "Show", ["All", "Links", "Images", "References"]),
            choice("duplicates", "Occurrences", ["Keep all", "Unique only"]),
        ],
        "Extract links",
    ),
    Tool(
        "markdown-formatter",
        "Markdown Formatter",
        None,
        [
            MD,
            MD_FILE,
            choice("bullets", "Indentation", ["2 spaces", "4 spaces"]),
            choice("wrap", "Prose wrapping", ["Preserve", "Wrap", "One line per paragraph"]),
            f("width", "Wrap width", "number", 80),
        ],
        "Format Markdown",
    ),
]
