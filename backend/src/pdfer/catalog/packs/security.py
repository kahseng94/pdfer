"""The browser handles encryption keys and file contents. Passphrases use operating-system randomness."""

from functools import lru_cache
from importlib.resources import files
import math
import secrets

from pdfer.developer.model import Tool, area, choice, field_spec as f, table, upload

GROUP = "Security"
PASSWORD = f("password", "Password", "password")
CONFIRM = f("confirmation", "Confirm password", "password")


@lru_cache
def eff_words():
    lines = files(__package__).joinpath("security_words_eff.txt").read_text(encoding="utf-8").splitlines()
    words = tuple(line.split("\t", 1)[1] for line in lines)
    if len(words) != 7776 or len(set(words)) != 7776:
        raise RuntimeError("The installed EFF wordlist is incomplete.")
    return words


def generate(v):
    count = v.number("words", 4, 20, integer=True)
    quantity = v.number("quantity", 1, 50, integer=True)
    separator = {"Hyphen": "-", "Space": " ", "Dot": "."}[v.text("separator")]
    words = eff_words()
    phrases = []
    for _ in range(quantity):
        chosen = [secrets.choice(words) for _ in range(count)]
        if v.text("case") == "Capitalize words":
            chosen = [s.capitalize() for s in chosen]
        phrases.append(separator.join(chosen))
    return {
        "text": "\n".join(phrases),
        **table(
            ["Measure", "Value"],
            [
                ("Words per phrase", count),
                ("EFF long wordlist", len(words)),
                ("Entropy per phrase", f"{math.log2(len(words)) * count:.1f} bits"),
            ],
        ),
    }


TOOLS = [
    Tool(
        "encrypt-text",
        "Encrypt Text",
        None,
        [area("Message"), PASSWORD, CONFIRM],
        "Encrypt message",
        "AES-256-GCM in this browser. The result is a Base64-encoded EVRY v1 message.",
    ),
    Tool(
        "decrypt-text",
        "Decrypt Text",
        None,
        [area("Base64 ciphertext"), PASSWORD],
        "Decrypt message",
        "Open an EVRY v1 message created by pdfer or JellyKit.",
    ),
    Tool(
        "encrypt-file",
        "Encrypt File",
        None,
        [upload("File to encrypt"), PASSWORD, CONFIRM],
        "Encrypt file",
        "Password and file contents stay in this browser. Downloads a password-protected .enc file.",
    ),
    Tool(
        "decrypt-file",
        "Decrypt File",
        None,
        [upload("Encrypted .enc file", accept=".enc,application/octet-stream"), PASSWORD],
        "Decrypt file",
        "Authenticate the EVRY v1 file and recover its original name and contents.",
    ),
    Tool(
        "passphrase-generator",
        "Passphrase Generator",
        generate,
        [
            f("words", "Words per phrase", "number", 6),
            f("quantity", "Number of phrases", "number", 1),
            choice("separator", "Separator", ["Hyphen", "Space", "Dot"]),
            choice("case", "Letter case", ["Original", "Capitalize words"]),
        ],
        "Generate passphrases",
        "Each word is selected independently using secure randomness from EFF’s 7,776-word long list.",
    ),
]
