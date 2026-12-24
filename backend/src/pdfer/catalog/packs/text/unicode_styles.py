"""Unicode text styles suitable for plain-text copy and paste."""

import string
import unicodedata

from pdfer.developer.model import Tool, area, choice, table

LETTERS = string.ascii_uppercase + string.ascii_lowercase
ALNUM = LETTERS + string.digits
DIGITS = "ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE".split()
FAMILIES = {
    "Bold": "BOLD",
    "Italic": "ITALIC",
    "Bold italic": "BOLD ITALIC",
    "Script": "SCRIPT",
    "Bold script": "BOLD SCRIPT",
    "Fraktur": "FRAKTUR",
    "Bold fraktur": "BOLD FRAKTUR",
    "Double-struck": "DOUBLE-STRUCK",
    "Sans serif": "SANS-SERIF",
    "Sans serif bold": "SANS-SERIF BOLD",
    "Sans serif italic": "SANS-SERIF ITALIC",
    "Sans serif bold italic": "SANS-SERIF BOLD ITALIC",
    "Monospace": "MONOSPACE",
}
LEGACY = {
    "Italic": {"h": "ℎ"},
    "Script": dict(zip("BEFHILMR ego".replace(" ", ""), "ℬℰℱℋℐℒℳℛℯℊℴ", strict=True)),
    "Fraktur": dict(zip("CHIRZ", "ℭℌℑℜℨ", strict=True)),
    "Double-struck": dict(zip("CHNPQRZ", "ℂℍℕℙℚℝℤ", strict=True)),
}


def mathematical(label, family):
    mapping = {}
    for c in ALNUM:
        tail = (
            ("DIGIT " + DIGITS[int(c)])
            if c.isdigit()
            else ("CAPITAL " if c.isupper() else "SMALL ") + c.upper()
        )
        try:
            target = unicodedata.lookup("MATHEMATICAL " + family + " " + tail)
        except KeyError:
            target = LEGACY.get(label, {}).get(c, c)
        mapping[c] = target
    return mapping


def letters_at(cap, small=None):
    return {c: chr((cap if c.isupper() or small is None else small) + ord(c.upper()) - 65) for c in LETTERS}


MAPS = {name: mathematical(name, prefix) for name, prefix in FAMILIES.items()}
MAPS["Circled"] = letters_at(0x24B6, 0x24D0) | dict(zip(string.digits, "⓪①②③④⑤⑥⑦⑧⑨"))
MAPS["Negative circled"] = letters_at(0x1F150) | dict(zip(string.digits, "⓿❶❷❸❹❺❻❼❽❾"))
MAPS["Squared"] = letters_at(0x1F130)
MAPS["Negative squared"] = letters_at(0x1F170)
MAPS["Parenthesized"] = letters_at(0x1F110, 0x249C) | dict(zip("123456789", "⑴⑵⑶⑷⑸⑹⑺⑻⑼"))
MAPS["Fullwidth"] = {chr(i): chr(i + 0xFEE0) for i in range(33, 127)} | {" ": "　"}
SMALL_CAPS = dict(zip(string.ascii_lowercase, "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘꞯʀꜱᴛᴜᴠᴡxʏᴢ", strict=True))
MAPS["Small caps"] = {c: SMALL_CAPS[c.lower()] for c in LETTERS}
MAPS["Superscript"] = dict(zip(string.ascii_lowercase, "ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖꟴʳˢᵗᵘᵛʷˣʸᶻ", strict=True)) | dict(
    zip(string.digits, "⁰¹²³⁴⁵⁶⁷⁸⁹")
)
MAPS["Subscript"] = dict(zip("aehijklmnoprstuvx", "ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ", strict=True)) | dict(
    zip(string.digits, "₀₁₂₃₄₅₆₇₈₉")
)
FLIP = dict(zip(string.ascii_lowercase, "ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz", strict=True))
FLIP.update(dict(zip(string.ascii_uppercase, "∀𐐒ƆᗡƎℲ⅁HIſʞ˥WNOԀΌᴚS⊥∩ΛMX⅄Z", strict=True)))
FLIP.update(
    {
        "?": "¿",
        "!": "¡",
        ".": "˙",
        ",": "'",
        "'": ",",
        "(": ")",
        ")": "(",
        "[": "]",
        "]": "[",
        "6": "9",
        "9": "6",
    }
)
MARKS = {
    "Strikethrough": "\u0336",
    "Underline": "\u0332",
    "Double underline": "\u0333",
    "Overline": "\u0305",
    "Slash": "\u0338",
    "Dotted": "\u0307",
    "Wave": "\u0330",
}
STYLES = [*MAPS, "Upside down", *MARKS]
assert len(STYLES) == 30


def clusters(text):
    groups = []
    for c in text:
        joined = groups and (
            unicodedata.combining(c)
            or c in "\ufe0f\ufe0e\u200d"
            or groups[-1].endswith("\u200d")
            or 0x1F3FB <= ord(c) <= 0x1F3FF
            or 0x1F1E6 <= ord(c) <= 0x1F1FF
            and len(groups[-1]) == 1
            and 0x1F1E6 <= ord(groups[-1]) <= 0x1F1FF
        )
        if joined:
            groups[-1] += c
        else:
            groups.append(c)
    return groups


def style(text, name):
    if name == "Upside down":
        return "".join(g.translate(str.maketrans(FLIP)) for g in reversed(clusters(text)))
    if name in MARKS:
        return "".join(g + (MARKS[name] if not g.isspace() else "") for g in clusters(text))
    return text.translate(str.maketrans(MAPS[name]))


def fancy(v):
    text = v.text()
    if len(text) > 30000:
        raise ValueError("Style up to 30,000 characters at once.")
    if v.text("style") == "All 30 styles":
        return table(["Style", "Styled text"], [(s, style(text, s)) for s in STYLES])
    return style(text, v.text("style"))


def plain(v):
    text = v.text()
    if v.text("direction") == "Upside-down text" or (
        v.text("direction") == "Detect style" and any(c in "ɐʇǝʍɥʎɹɯ¿¡˙" for c in text)
    ):
        inverse = {target: source for source, target in reversed(FLIP.items())}
        text = "".join(g.translate(str.maketrans(inverse)) for g in reversed(clusters(text)))
    inverse = {}
    for name, mapping in MAPS.items():
        for c, target in mapping.items():
            if c == target:
                continue
            # The compact alphabets share a glyph between upper and lower case.
            inverse.setdefault(target, c.lower() if name == "Small caps" else c)
    text = text.translate(str.maketrans(inverse))
    return unicodedata.normalize("NFKC", "".join(c for c in text if c not in MARKS.values()))


SAMPLE = area("Text", "Field notes 2026")
UNICODE_TOOLS = [
    Tool(
        "fancy-text-generator",
        "Fancy Text Generator",
        fancy,
        [SAMPLE, choice("style", "Style", ["All 30 styles", *STYLES])],
        "Style text",
    ),
    Tool(
        "bold-text-generator", "Bold Text Generator", lambda v: style(v.text(), "Bold"), [SAMPLE], "Make bold"
    ),
    Tool(
        "italic-text-generator",
        "Italic Text Generator",
        lambda v: style(v.text(), "Italic"),
        [SAMPLE],
        "Make italic",
    ),
    Tool(
        "cursive-text-generator",
        "Cursive Text Generator",
        lambda v: style(v.text(), "Script"),
        [SAMPLE],
        "Make cursive",
    ),
    Tool(
        "strikethrough-text",
        "Strikethrough Text",
        lambda v: style(v.text(), "Strikethrough"),
        [SAMPLE],
        "Strike through",
    ),
    Tool(
        "upside-down-text",
        "Upside Down Text",
        lambda v: style(v.text(), "Upside down"),
        [SAMPLE],
        "Turn upside down",
    ),
    Tool(
        "small-caps-text",
        "Small Caps Text",
        lambda v: style(v.text(), "Small caps"),
        [SAMPLE],
        "Make small caps",
    ),
    Tool("bubble-text", "Bubble Text", lambda v: style(v.text(), "Circled"), [SAMPLE], "Create bubble text"),
    Tool(
        "fancy-to-plain-text",
        "Fancy Text to Plain Text",
        plain,
        [
            area("Styled text", "𝐅𝐢𝐞𝐥𝐝 𝐧𝐨𝐭𝐞𝐬"),
            choice("direction", "Source style", ["Detect style", "Keep reading order", "Upside-down text"]),
        ],
        "Restore plain text",
        "Styles that use the same glyph for both cases cannot preserve the original capitalization.",
    ),
]
