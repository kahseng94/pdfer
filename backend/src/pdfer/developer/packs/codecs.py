"""Strict byte and character encodings with reversible UTF-8 inputs."""

import base64
import codecs
import html
import re
import unicodedata

from ..model import Tool, area, choice, table

GROUP = "Text encodings"
MODE = choice("direction", "Direction", ["Encode", "Decode"])
TEXT = area("Text or encoded values", "Hello, 世界")


def read_bytes(text, base):
    tokens = re.split(r"[\s,;]+", text.strip()) if text.strip() else []
    if base == 16:
        cleaned = re.sub(r"0[xX]|[\s,:;-]", "", text)
        if len(cleaned) % 2:
            raise ValueError("Each hexadecimal byte needs two digits.")
        return bytes.fromhex(cleaned)
    if base == 2 and len(tokens) == 1 and len(tokens[0]) > 8 and set(tokens[0]) <= {"0", "1"}:
        if len(tokens[0]) % 8:
            raise ValueError("Binary input must contain complete bytes.")
        tokens = [tokens[0][i : i + 8] for i in range(0, len(tokens[0]), 8)]
    try:
        return bytes(int(t, base) for t in tokens)
    except ValueError:
        raise ValueError(f"Enter base-{base} byte values between 0 and 255.") from None


def byte_converter(base, fmt, force=None):
    def convert(v):
        if (force or v.text("direction")) == "Decode":
            return read_bytes(v.text(), base).decode("utf-8")
        return " ".join(format(n, fmt) for n in v.text().encode())

    return convert


def unicode_escapes(v):
    if v.text("direction") == "Encode":
        raw = v.text().encode("utf-16-be")
        return "".join(f"\\u{int.from_bytes(raw[i : i + 2]):04X}" for i in range(0, len(raw), 2))
    pattern = r"\\u\{([A-Fa-f0-9]{1,6})\}|\\u([A-Fa-f0-9]{4})|\\U([A-Fa-f0-9]{8})|\\\\|\\[uU]"

    def replace(m):
        if m[0] == "\\\\":
            return "\\"
        digits = next((g for g in m.groups() if g), None)
        if digits is None:
            raise ValueError("Incomplete Unicode escape.")
        return chr(int(digits, 16))

    decoded = re.sub(pattern, replace, v.text())
    return decoded.encode("utf-16-le", "surrogatepass").decode("utf-16-le")


def code_points(v):
    if v.text("direction") == "Encode":
        return " ".join(f"U+{ord(c):04X}" for c in v.text())
    out = []
    for token in re.split(r"[\s,]+", v.text().strip()):
        if not token:
            continue
        match = re.fullmatch(r"(?:U\+|0x)?([a-f0-9]{1,6})", token, re.IGNORECASE)
        if not match:
            raise ValueError(f"Invalid code point {token!r}.")
        code = int(match[1], 16)
        if code > 0x10FFFF or 0xD800 <= code <= 0xDFFF:
            raise ValueError("Use Unicode scalar values outside the surrogate range.")
        out.append(chr(code))
    return "".join(out)


def base32(v):
    if v.text("direction") == "Encode":
        return base64.b32encode(v.text().encode()).decode()
    text = "".join(v.text().split())
    return base64.b32decode(text + "=" * (-len(text) % 8), casefold=True).decode("utf-8")


MORSE = dict(
    zip(
        "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,?'/!()-:@=+",
        ".- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --.. ----- .---- ..--- ...-- ....- ..... -.... --... ---.. ----. .-.-.- --..-- ..--.. .----. -..-. -.-.-- -.--. -.--.- -....- ---... .--.-. -...- .-.-.".split(),
        strict=True,
    )
)


def morse(v):
    if v.text("direction") == "Encode":
        try:
            return " / ".join(" ".join(MORSE[c] for c in word) for word in v.text().upper().split())
        except KeyError as exc:
            raise ValueError(f"Unsupported Morse character {exc.args[0]!r}.") from None
    alphabet = {value: key for key, value in MORSE.items()}
    try:
        return " ".join("".join(alphabet[c] for c in word.split()) for word in v.text().split("/"))
    except KeyError as exc:
        raise ValueError(f"Unknown Morse symbol {exc.args[0]!r}.") from None


def inspect_chars(v):
    if len(v.text()) > 30000:
        raise ValueError("Inspect up to 30,000 characters at once.")
    return table(
        ["Character", "Code point", "Unicode name", "Category", "UTF-8 bytes", "UTF-16 BE bytes"],
        [
            [
                c if c.isprintable() and not c.isspace() else repr(c),
                f"U+{ord(c):04X}",
                unicodedata.name(c, "Unnamed"),
                unicodedata.category(c),
                c.encode().hex(" "),
                c.encode("utf-16-be").hex(" "),
            ]
            for c in v.text()
        ],
    )


TOOLS = [
    Tool("hex-encoder", "Hex Encoder", byte_converter(16, "02x", "Encode"), [TEXT], "Encode"),
    Tool(
        "hex-decoder",
        "Hex Decoder",
        byte_converter(16, "02x", "Decode"),
        [area("Hexadecimal bytes", "48 69")],
        "Decode",
    ),
    Tool("binary-converter", "Text ⇄ Binary", byte_converter(2, "08b"), [TEXT, MODE], "Convert"),
    Tool(
        "ascii-converter",
        "Text ⇄ ASCII Codes",
        byte_converter(10, "d"),
        [TEXT, MODE],
        "Convert",
        "Uses ASCII values for ASCII characters and UTF-8 bytes for other characters.",
    ),
    Tool("octal-converter", "Text ⇄ Octal", byte_converter(8, "03o"), [TEXT, MODE], "Convert"),
    Tool("unicode-converter", "Unicode Escape Converter", unicode_escapes, [TEXT, MODE], "Convert"),
    Tool("code-point-converter", "Text ⇄ Unicode Code Points", code_points, [TEXT, MODE], "Convert"),
    Tool("base32-encoder", "Base32 Encode / Decode", base32, [TEXT, MODE], "Convert"),
    Tool("rot13", "ROT13", lambda v: codecs.encode(v.text(), "rot_13"), [TEXT], "Transform"),
    Tool(
        "morse-code",
        "Morse Code Translator",
        morse,
        [area("Text or Morse code", "HELLO WORLD"), MODE],
        "Translate",
    ),
    Tool("unicode-inspector", "Unicode Character Inspector", inspect_chars, [TEXT], "Inspect"),
    Tool(
        "html-entities",
        "HTML Encoder",
        lambda v: html.escape(v.text(), quote=True),
        [area("Text", '<p class="note">A & B</p>')],
        "Encode",
    ),
    Tool(
        "html-decode",
        "HTML Decoder",
        lambda v: html.unescape(v.text()),
        [area("HTML entities", "&lt;p&gt;A &amp; B&lt;/p&gt;")],
        "Decode",
    ),
]
