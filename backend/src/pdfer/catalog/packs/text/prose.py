"""Line editing, text extraction and descriptive counts."""

from collections import Counter
import random
import re
import unicodedata

from pdfer.developer.model import Tool, area, choice, field_spec as f, table

PLAIN = area("Text", "A small field notebook.\nA second line.\nA final note.")
WORDS = re.compile(r"[^\W_]+(?:['’][^\W_]+)*", re.UNICODE)
UNIQUE = choice("duplicates", "Occurrences", ["Keep all", "Unique only"])


def lines_with_endings(text):
    parts = re.split(r"(\r\n|\r|\n)", text)
    lines, ends = parts[::2], parts[1::2]
    if lines and lines[-1] == "" and ends:
        lines.pop()
    return lines, ends


def join_lines(lines, ends):
    return "".join(line + (ends[i] if i < len(ends) else "") for i, line in enumerate(lines))


def reorder(v, shuffle=False):
    lines, ends = lines_with_endings(v.text())
    if shuffle:
        random.SystemRandom().shuffle(lines)
    else:
        lines.reverse()
    return join_lines(lines, ends)


def numbered(v):
    lines, ends = lines_with_endings(v.text())
    sep = {"Period and space": ". ", "Tab": "\t", "Vertical bar": " | "}[v.text("separator")]
    if v.text("direction") == "Add":
        start = v.number("start", 0, 1_000_000_000, integer=True)
        lines = [f"{start + i}{sep}{line}" for i, line in enumerate(lines)]
    else:
        prefix = re.compile(r"^\d+" + re.escape(sep))
        lines = [prefix.sub("", line, count=1) for line in lines]
    return join_lines(lines, ends)


def matches_text(v, found):
    found = list(found)
    if v.text("duplicates") == "Unique only":
        found = list(dict.fromkeys(found))
    return "\n".join(found)


def mentions(v):
    return matches_text(v, (m[0] for m in re.finditer(r"(?<![\w.@+\-])@[\w]+", v.text())))


NUMBER = re.compile(r"[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?")


def numbers(v):
    return matches_text(v, (m[0] for m in NUMBER.finditer(v.text())))


# A matcher for plausible contact numbers, with an optional country code and extension.
# Validate the digit count of the main number separately from its extension.
PHONE = re.compile(
    r"(?<![\w+])(?P<main>(?:\+\d{1,3}[\s.()-]*)?(?:\(\d{2,5}\)|\d{1,5})(?:[ .()\-]*\d){4,14})(?P<extension>[ \t]*(?:ext\.?|extension|x|#)[ \t]*\d{1,8})?(?![\w])",
    re.I,
)


def phones(v):
    found = []
    for line in v.text().splitlines():
        for m in PHONE.finditer(line):
            main = m["main"].strip()
            digits = re.sub(r"\D", "", main)
            if not 7 <= len(digits) <= 15:
                continue
            if re.fullmatch(r"\d{4}-\d{1,2}-\d{1,2}|\d{1,2}-\d{1,2}-\d{4}", main):
                continue
            found.append((main + (m["extension"] or "")).strip())
    return matches_text(v, found)


def remove_spaces(v):
    if v.text("kind") == "All whitespace":
        return re.sub(r"\s+", " ", v.text())
    pattern = r"[^\S\r\n]+" if v.text("kind") == "Spaces and tabs" else r" +"
    return re.sub(pattern, " ", v.text())


def words(text):
    return [m[0] for m in WORDS.finditer(unicodedata.normalize("NFC", text))]


def duplicate_words(v):
    raw = unicodedata.normalize("NFC", v.text())
    minimum = v.number("min", 2, 100000, integer=True)
    sensitive = v.text("case") == "Match case"
    counts = Counter()
    doubles = Counter()
    first = {}
    previous = None
    end = 0
    for m in WORDS.finditer(raw):
        term = m[0] if sensitive else m[0].casefold()
        counts[term] += 1
        first.setdefault(term, m[0])
        if term == previous and raw[end : m.start()].isspace():
            doubles[term] += 1
        previous = term
        end = m.end()
    rows = [[first[term], n, doubles[term]] for term, n in counts.most_common() if n >= minimum]
    return table(["Word", "Occurrences", "Adjacent repeat pairs"], rows)


def repeated(v):
    length = v.number("words", 2, 12, integer=True)
    minimum = v.number("min", 2, 10000, integer=True)
    tokens = words(v.text())
    if len(tokens) > 120000:
        raise ValueError("Analyze up to 120,000 words at once.")
    corpus = tokens if v.text("case") == "Match case" else [w.casefold() for w in tokens]
    counts = Counter(tuple(corpus[i : i + length]) for i in range(len(corpus) - length + 1))
    rows = [[" ".join(phrase), count] for phrase, count in counts.most_common() if count >= minimum]
    return table(["Phrase", "Occurrences"], rows)


ABBREVIATIONS = {"mr.", "mrs.", "ms.", "dr.", "prof.", "sr.", "jr.", "st.", "vs.", "e.g.", "i.e."}


def sentences(text):
    start = 0
    result = []
    for m in re.finditer(r"""(?:[.!?]+["'’”)\]]*(?=\s|$)|[。！？]+[」』”’]?|\n[ \t]*\n)""", text):
        if m[0] == ".":
            tail = text[max(0, m.end() - 12) : m.end()].lower()
            if any(
                tail == abbr or tail.endswith(" " + abbr) or tail.endswith("\n" + abbr)
                for abbr in ABBREVIATIONS
            ):
                continue
        sentence = text[start : m.end()].strip()
        if sentence:
            result.append(sentence)
        start = m.end()
    last = text[start:].strip()
    if last:
        result.append(last)
    return result


def syllables(word):
    text = re.sub("[^a-z]", "", word.lower())
    if len(text) < 4:
        return 1
    if text.endswith("e") and not text.endswith(("le", "ye")):
        text = text[:-1]
    return max(1, len(re.findall("[aeiouy]+", text)))


def sentence_count(v):
    parts = sentences(v.text())
    tokens = words(v.text())
    count = len(parts)
    reading = None
    if count and tokens and all(re.fullmatch(r"[A-Za-z]+(?:['’][A-Za-z]+)*", w) for w in tokens):
        reading = (
            206.835 - 1.015 * len(tokens) / count - 84.6 * sum(syllables(w) for w in tokens) / len(tokens)
        )
    return table(
        ["Measure", "Value"],
        [
            ("Sentences", count),
            ("Words", len(tokens)),
            ("Average words per sentence", round(len(tokens) / count, 2) if count else 0),
            (
                "Estimated English Flesch reading ease",
                round(reading, 1) if reading is not None else "Unavailable for this text",
            ),
        ],
    )


def paragraphs(v):
    pattern = r"(?:\r?\n[ \t]*){2,}|\r[ \t]*\r" if v.text("breaks") == "Blank lines" else r"\r\n|\r|\n"
    paras = [p.strip() for p in re.split(pattern, v.text()) if p.strip()]
    count = [len(words(p)) for p in paras]
    return {
        "text": f"{len(paras)} paragraphs · {sum(count)} words",
        **table(
            ["Paragraph", "Words", "First words"],
            [(i + 1, n, " ".join(words(p)[:8])) for i, (p, n) in enumerate(zip(paras, count))],
        ),
    }


LOREM = (
    "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua "
    "ut enim ad minim veniam quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat duis aute irure dolor "
    "in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur excepteur sint occaecat cupidatat non proident "
    "sunt in culpa qui officia deserunt mollit anim id est laborum cras vehicula ligula vitae volutpat aliquet neque massa facilisis "
    "phasellus viverra arcu finibus curabitur integer porta eleifend vestibulum dictum ornare auctor mattis"
).split()


def lorem(v):
    total = v.number("count", 1, 1000, integer=True)
    unit = v.text("unit")
    rng = random.SystemRandom()
    first = v.text("start") == "Start with Lorem ipsum"

    def make(n):
        nonlocal first
        subset = LOREM[: min(5, n)] if first else []
        first = False
        while len(subset) < n:
            subset.append(rng.choice(LOREM))
        return " ".join(subset).capitalize()

    def sentence():
        return make(rng.randint(8, 17)) + "."

    if unit == "Words":
        return make(total)
    if unit == "Sentences":
        return " ".join(sentence() for _ in range(total))
    return "\n\n".join(" ".join(sentence() for _ in range(4)) for _ in range(total))


CASE = choice("case", "Letter case", ["Ignore case", "Match case"])
PROSE_TOOLS = [
    Tool("reverse-lines", "Reverse Lines", reorder, [PLAIN], "Reverse lines"),
    Tool("shuffle-lines", "Shuffle Lines", lambda v: reorder(v, True), [PLAIN], "Shuffle lines"),
    Tool(
        "extract-mentions",
        "Extract Mentions",
        mentions,
        [area("Text", "Thanks @alex and @sam."), UNIQUE],
        "Extract mentions",
    ),
    Tool(
        "extract-numbers",
        "Extract Numbers",
        numbers,
        [area("Text", "The balance was -12.50 and 3.1e2 was added."), UNIQUE],
        "Extract numbers",
    ),
    Tool(
        "extract-phone-numbers",
        "Extract Phone Numbers",
        phones,
        [area("Text", "Call +1 (604) 555-0123 or 555-0189 ext 4."), UNIQUE],
        "Extract phone numbers",
    ),
    Tool(
        "lorem-ipsum",
        "Lorem Ipsum",
        lorem,
        [
            choice("unit", "Output units", ["Paragraphs", "Sentences", "Words"]),
            f("count", "Count", "number", 3),
            choice("start", "Opening", ["Start with Lorem ipsum", "Random opening"]),
        ],
        "Generate text",
    ),
    Tool(
        "line-numbers",
        "Line Numbers",
        numbered,
        [
            PLAIN,
            choice("direction", "Action", ["Add", "Remove"]),
            f("start", "Starting number", "number", 1),
            choice("separator", "Number separator", ["Period and space", "Tab", "Vertical bar"]),
        ],
        "Apply",
    ),
    Tool(
        "remove-extra-spaces",
        "Remove Extra Spaces",
        remove_spaces,
        [
            area("Text", "One   two  three"),
            choice("kind", "Collapse", ["Spaces only", "Spaces and tabs", "All whitespace"]),
        ],
        "Collapse spaces",
    ),
    Tool(
        "smart-quotes",
        "Smart Quotes to Straight",
        lambda v: v.text().translate(str.maketrans({k: "'" for k in "‘’‚‛"} | {k: '"' for k in "“”„‟"})),
        [area("Text", "“It’s ready.”")],
        "Convert quotes",
    ),
    Tool(
        "duplicate-word-finder",
        "Duplicate Word Finder",
        duplicate_words,
        [
            area("Text", "The the example repeats the word."),
            f("min", "Minimum occurrences", "number", 2),
            CASE,
        ],
        "Find duplicate words",
    ),
    Tool(
        "repeated-phrase-finder",
        "Repeated Phrase Finder",
        repeated,
        [
            area("Text", "Field notes were useful. The field notes were clear."),
            f("words", "Words per phrase", "number", 2),
            f("min", "Minimum occurrences", "number", 2),
            CASE,
        ],
        "Find repeated phrases",
    ),
    Tool(
        "sentence-counter",
        "Sentence Counter",
        sentence_count,
        [area("Text", "One short sentence. Another follows!")],
        "Count sentences",
    ),
    Tool(
        "paragraph-counter",
        "Paragraph Counter",
        paragraphs,
        [
            area("Text", "One short paragraph.\n\nA second paragraph."),
            choice("breaks", "Paragraph boundaries", ["Blank lines", "Every line break"]),
        ],
        "Count paragraphs",
    ),
]
