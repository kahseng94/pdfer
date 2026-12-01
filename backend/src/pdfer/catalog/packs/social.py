"""Social writing tools. Imported captions and drafts stay on this computer."""

from __future__ import annotations

import re
import unicodedata

import regex

from pdfer.developer.model import Tool, area, choice, field_spec as field, table, upload

GROUP = "Social"
CAPTION = area("Text", "A morning on the coast.\n\n#FieldNotes #Travel")
GRAPHEME = regex.compile(r"\X")
EMOJI = regex.compile(r"\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|\uFE0F|\u20E3")
TAG = regex.compile(r"(?<![\p{L}\p{N}_])#([\p{L}\p{M}\p{N}_]+)")
URL = regex.compile(
    r"(?<![\w@])(?:(?:https?://|www\.)[^\s<>\x22]+|(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}(?::\d+)?(?:[/\x3f#][^\s<>\x22]*)?)(?![\w@])",
    regex.I,
)
GSM_BASIC = set(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"
)
GSM_EXTENDED = set("\f^{}\\[~]|€")
PLATFORMS = {"X standard": 280, "Threads": 500, "Bluesky": 300, "Mastodon": 500}
X_LIGHT = ((0, 4351), (8192, 8205), (8208, 8223), (8242, 8247))


def graphemes(text):
    return GRAPHEME.findall(text)


def url_parts(text):
    start = 0
    for match in URL.finditer(text):
        candidate = match.group().rstrip(".,!?:;'’”")
        for left, right in (("(", ")"), ("[", "]"), ("{", "}")):
            while candidate.endswith(right) and candidate.count(right) > candidate.count(left):
                candidate = candidate[:-1]
        if not candidate:
            continue
        if match.start() > start:
            yield False, text[start : match.start()]
        yield True, candidate
        start = match.start() + len(candidate)
    if start < len(text):
        yield False, text[start:]


def x_grapheme(s):
    if EMOJI.search(s):
        return 2
    return sum(1 if any(lo <= ord(c) <= hi for lo, hi in X_LIGHT) else 2 for c in s)


def units(text, platform):
    for is_url, part in url_parts(text):
        if is_url:
            length = (
                23
                if platform in ("X standard", "Mastodon")
                else len(graphemes(part))
                if platform == "Bluesky"
                else len(part)
            )
            yield part, length, True
        else:
            for g in graphemes(part):
                length = x_grapheme(g) if platform == "X standard" else len(g) if platform == "Threads" else 1
                yield g, length, False


def sms_count(text):
    if all(c in GSM_BASIC or c in GSM_EXTENDED for c in text):
        encoding = "GSM-7"
        widths = [2 if c in GSM_EXTENDED else 1 for c in text]
        single, joined = 160, 153
    else:
        encoding = "Unicode (UTF-16)"
        widths = [2 if ord(c) > 0xFFFF else 1 for c in text]
        single, joined = 70, 67
    length = sum(widths)
    if length <= single:
        return encoding, length, 1 if length else 0, single, single - length
    # A GSM escape and its following symbol, or a UTF-16 surrogate pair,
    # belong to the same segment even at a concatenation boundary.
    segments, used = 1, 0
    for width in widths:
        if used + width > joined:
            segments += 1
            used = 0
        used += width
    return encoding, length, segments, joined, joined - used


def counter(v):
    text = unicodedata.normalize("NFC", v.text())
    if len(text) > 200000:
        raise ValueError("Use at most 200,000 characters per draft.")
    count = len(text)
    clusters = len(graphemes(text))
    utf16 = len(text.encode("utf-16-le")) // 2
    x = sum(weight for _, weight, _ in units(text, "X standard"))
    bsky_bytes = len(text.encode())
    items = [
        ("X standard post", x, 280, "weighted; links use 23"),
        ("Instagram caption", count, 2200, "characters"),
        ("LinkedIn post", count, 3000, "characters"),
        ("TikTok video publishing API", utf16, 2200, "UTF-16 units"),
        ("YouTube title", count, 100, "characters"),
        ("YouTube description", count, 5000, "characters"),
        ("Threads post", count, 500, "characters"),
        ("Bluesky post", clusters, 300, "graphemes"),
        ("Bluesky UTF-8 limit", bsky_bytes, 3000, "bytes"),
        ("SEO title reference", count, 60, "editorial target"),
        ("SEO description reference", count, 160, "editorial target"),
    ]
    rows = [[name, n, limit, limit - n, unit] for name, n, limit, unit in items]
    encoding, n, segments, capacity, remaining = sms_count(v.text())
    rows.append(
        [
            "SMS",
            n,
            capacity * max(1, segments),
            remaining,
            f"{encoding} · {segments} message segment(s) · remaining in final segment",
        ]
    )
    return table(["Destination", "Used", "Limit / capacity", "Remaining", "Measurement"], rows)


def breaks(text, mode):
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    blank = {"Instagram": "\u2800", "LinkedIn": "\u2063", "Plain text": ""}[mode]
    return "\n".join(
        blank if not line.strip(" \t\u2800\u2063\u200b") else line.rstrip() for line in text.split("\n")
    )


def caption(v):
    source = v.text().strip()
    seen = {}
    append = v.text("tags") == "Collect tags at end"

    def replace(match):
        tag = match[1]
        key = tag.casefold()
        if key in seen:
            return ""
        seen[key] = "#" + tag
        return "" if append else "#" + tag

    body = TAG.sub(replace, source)
    extra = []
    for token in regex.findall(r"[\p{L}\p{N}\p{M}_]+", v.text("extra")):
        key = token.casefold()
        if key not in seen:
            seen[key] = "#" + token
            extra.append("#" + token)
    body = "\n".join(re.sub(r"[ \t]{2,}", " ", line).rstrip() for line in body.splitlines()).strip()
    tail = " ".join(seen.values() if append else extra)
    return breaks("\n\n".join(part for part in (body, tail) if part), v.text("platform"))


def split_thread(v):
    platform = v.text("platform")
    limit = PLATFORMS[platform]
    if platform == "Mastodon":
        limit = v.number("limit", 20, 10000, integer=True)
    text = unicodedata.normalize("NFC", v.text()).strip()
    if not text:
        raise ValueError("Enter text to split.")
    if len(text) > 200000:
        raise ValueError("Split up to 200,000 characters at once.")
    tokens = list(units(text, platform))
    mode = v.text("numbering")

    def marker(i, total):
        return "" if mode == "None" else f"{i}/{total} " if mode == "Prefix" else f" ({i}/{total})"

    def pack(total):
        pieces = []
        start = 0
        while start < len(tokens):
            while start < len(tokens) and tokens[start][0].isspace():
                start += 1
            if start == len(tokens):
                break
            suffix = marker(len(pieces) + 1, total)
            budget = limit - len(suffix)
            if budget <= 0:
                raise ValueError("The limit leaves no space for numbered content.")
            count = used = 0
            end = start
            boundary = start
            while end < len(tokens):
                part, weight, _ = tokens[end]
                encoded = len(part.encode())
                if count + weight > budget or (platform == "Bluesky" and used + encoded + len(suffix) > 3000):
                    break
                count += weight
                used += encoded
                end += 1
                if part.isspace():
                    boundary = end
            if end == start:
                raise ValueError("A URL or grapheme cannot fit in one post with these settings.")
            if end < len(tokens) and boundary > start and not tokens[end][0].isspace():
                end = boundary
            body = "".join(s for s, _, _ in tokens[start:end]).strip()
            pieces.append(suffix + body if mode == "Prefix" else body + suffix)
            start = end
        return pieces

    estimated = 1
    while True:
        pieces = pack(estimated)
        if len(pieces) == estimated or mode == "None":
            break
        estimated = len(pieces)
    checks = []
    for i, post in enumerate(pieces, 1):
        used = sum(weight for _, weight, _ in units(post, platform))
        checks.append([i, used, limit - used, post])
    return {"text": "\n\n".join(pieces), **table(["Post", "Used", "Remaining", "Text"], checks)}


def hashtags(v):
    source = unicodedata.normalize("NFC", v.text())
    separator = r"[\s,#;]+" if v.text("split") == "Each word" else r"[,#;\n]+"
    unique = {}
    for phrase in regex.split(separator, source):
        words = regex.findall(r"[\p{L}\p{N}][\p{L}\p{M}\p{N}]*", phrase)
        if not words:
            continue
        style = v.text("case")
        if style == "CamelCase":
            # Keep existing word boundaries in #FieldNotes while normalizing all-caps words.
            words = [w[:1].upper() + (w[1:].lower() if w.isupper() else w[1:]) for w in words]
        tag = "".join(words)
        if style == "lowercase":
            tag = tag.lower()
        unique.setdefault(tag.casefold(), "#" + tag)
    tags = (
        sorted(unique.values(), key=str.casefold)
        if v.text("order") == "Alphabetical"
        else list(unique.values())
    )
    return " ".join(tags[: v.number("limit", 1, 10000, integer=True)])


COMPOSERS = {
    "og-image-maker": "Open Graph Image (1200×630)",
    "social-image-maker": "Social Image Maker",
    "social-image-resizer": "Social Image Resizer",
    "instagram-post-image": "Instagram Post (1080×1080)",
    "instagram-story-image": "Instagram Story (1080×1920)",
    "x-post-image": "X / Twitter Post Image (1600×900)",
    "x-header-image": "X / Twitter Header (1500×500)",
    "linkedin-post-image": "LinkedIn Post (1200×627)",
    "linkedin-banner-image": "LinkedIn Banner (1584×396)",
    "youtube-thumbnail-image": "YouTube Thumbnail (1280×720)",
    "youtube-banner-image": "YouTube Banner (2560×1440)",
    "profile-picture-maker": "Profile Picture Maker",
}
TOOLS = [
    *(Tool(slug, name, None, [upload("Optional photo", accept="image/*")], "Compose image") for slug, name in COMPOSERS.items()),
    Tool(
        "hashtag-formatter",
        "Hashtag Formatter",
        hashtags,
        [
            area("Phrases", "field notes, Pacific coast, morning light"),
            choice("split", "Separate phrases by", ["Commas, lines or #", "Each word"]),
            choice("case", "Letter case", ["CamelCase", "lowercase", "Keep original"]),
            choice("order", "Order", ["As entered", "Alphabetical"]),
            field("limit", "Maximum tags", "number", 30),
        ],
        "Format hashtags",
        live=True,
    ),
    Tool(
        "social-character-counter",
        "Social Character Counter",
        counter,
        [CAPTION],
        "Count characters",
        "X uses weighted characters; SEO rows are display-length targets. SMS encoding and multipart capacity are shown separately.",
        live=True,
    ),
    Tool(
        "caption-formatter",
        "Caption Formatter",
        caption,
        [
            CAPTION,
            choice("platform", "Blank lines", ["Instagram", "LinkedIn", "Plain text"]),
            choice("tags", "Hashtags", ["Collect tags at end", "Keep first occurrence in place"]),
            field("extra", "Additional hashtags"),
        ],
        "Format caption",
    ),
    Tool(
        "line-break-formatter",
        "Line Break Formatter",
        lambda v: breaks(v.text(), v.text("platform")),
        [CAPTION, choice("platform", "Destination", ["Instagram", "LinkedIn", "Plain text"])],
        "Format line breaks",
    ),
    Tool(
        "thread-splitter",
        "Thread Splitter",
        split_thread,
        [
            area("Draft", "A field note from the coast."),
            choice("platform", "Platform", list(PLATFORMS)),
            field("limit", "Mastodon instance character limit", "number", 500),
            choice("numbering", "Numbering", ["Suffix", "Prefix", "None"]),
        ],
        "Split thread",
    ),
]
