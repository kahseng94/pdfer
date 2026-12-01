"""Unicode-aware identifier, prose and whitespace tools."""

import re
import unicodedata

from ..model import Tool, area, choice, table

GROUP = "Text and naming"
TEXT = area("Text", "HTTPServer response time")


def words(text):
    tokens, current = [], ""
    chars = unicodedata.normalize("NFC", text)
    for i, char in enumerate(chars):
        if not char.isalnum() and not unicodedata.category(char).startswith("M"):
            if current:
                tokens.append(current)
                current = ""
            continue
        prev = current[-1:] or " "
        following = chars[i + 1 : i + 2]
        boundary = (
            prev.islower()
            and char.isupper()
            or prev.isupper()
            and char.isupper()
            and following.islower()
            or current
            and (prev.isdigit() != char.isdigit())
            and not unicodedata.combining(char)
        )
        if current and boundary:
            tokens.append(current)
            current = ""
        current += char
    if current:
        tokens.append(current)
    return tokens


def identifier(style):
    def convert(v):
        parts = [p.lower() for p in words(v.text())]
        if style in ("camel", "pascal"):
            titled = [p[:1].upper() + p[1:] for p in parts]
            if style == "camel" and parts:
                titled[0] = parts[0]
            return "".join(titled)
        return style.join(parts)

    return convert


def slug(v):
    text = v.text()
    if v.text("alphabet") == "ASCII":
        text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return "-".join(p.lower() for p in words(text))


def sentence(v):
    text = v.text().lower()
    return re.sub(
        r"(^|[.!?。！？]\s*|\n\s*)([^\W\d_])", lambda m: m[1] + m[2].upper(), text, flags=re.MULTILINE
    )


def whitespace(v):
    markers = {
        " ": "·",
        "\t": "⇥",
        "\r": "␍",
        "\n": "↵\n",
        "\u00a0": "⍽",
        "\u200b": "⟦ZWSP⟧",
        "\ufeff": "⟦BOM⟧",
    }
    counts, output = {}, []
    for c in v.text():
        if c in markers or c.isspace() or unicodedata.category(c) == "Cf":
            counts[c] = counts.get(c, 0) + 1
            output.append(markers.get(c, f"⟦U+{ord(c):04X}⟧"))
        else:
            output.append(c)
    return {
        **table(
            ["Character", "Code point", "Count"],
            [
                [
                    unicodedata.name(
                        c, {"\n": "Line feed", "\t": "Tab", "\r": "Carriage return"}.get(c, "Control")
                    ),
                    f"U+{ord(c):04X}",
                    amount,
                ]
                for c, amount in counts.items()
            ],
        ),
        "text": "".join(output),
    }


TOOLS = [
    Tool("camel-case", "camelCase", identifier("camel"), [TEXT], "Convert"),
    Tool("pascal-case", "PascalCase", identifier("pascal"), [TEXT], "Convert"),
    Tool("snake-case", "snake_case", identifier("_"), [TEXT], "Convert"),
    Tool("kebab-case", "kebab-case", identifier("-"), [TEXT], "Convert"),
    Tool("constant-case", "CONSTANT_CASE", lambda v: identifier("_")(v).upper(), [TEXT], "Convert"),
    Tool("dot-case", "dot.case", identifier("."), [TEXT], "Convert"),
    Tool("path-case", "path/case", identifier("/"), [TEXT], "Convert"),
    Tool("lowercase", "lowercase", lambda v: v.text().lower(), [TEXT], "Convert"),
    Tool("uppercase", "UPPERCASE", lambda v: v.text().upper(), [TEXT], "Convert"),
    Tool(
        "title-case",
        "Title Case",
        lambda v: re.sub(
            r"[^\W\d_]+(?:['’][^\W\d_]+)*", lambda m: m[0][:1].upper() + m[0][1:].lower(), v.text()
        ),
        [TEXT],
        "Convert",
    ),
    Tool("sentence-case", "Sentence case", sentence, [TEXT], "Convert"),
    Tool(
        "slug-generator",
        "Slug Generator",
        slug,
        [TEXT, choice("alphabet", "Alphabet", ["Unicode", "ASCII"])],
        "Create slug",
    ),
    Tool(
        "whitespace-visualizer",
        "Whitespace Visualizer",
        whitespace,
        [area("Text", "two words\tand a line\nbreak")],
        "Show whitespace",
    ),
]
