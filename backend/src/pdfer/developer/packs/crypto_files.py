"""Local hashes, standards-based tokens and cryptographically random key material."""

import base64
import binascii
import hashlib
import hmac
import io
import re
import secrets
import struct
import time
import uuid
import zipfile
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlencode, urlsplit

import jwt
import qrcode
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ed25519, rsa
from qrcode.image.svg import SvgPathImage

from ..model import Download, Tool, area, choice, data_uri, field_spec as f, pretty, table, upload

GROUP = "Files, keys and tokens"
ALGORITHMS = {"SHA-256": "sha256", "SHA-384": "sha384", "SHA-512": "sha512", "SHA-1": "sha1"}
HASH = choice("algorithm", "Digest", list(ALGORITHMS))
TEXT = area("Text", "Hello")
FILE = upload("File (takes precedence over text)")
ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
COUNT = f("count", "Count", "number", 1)


def digest(v, verify=False):
    data = v.file().content if verify else v.bytes()
    alg = ALGORITHMS[v.text("algorithm")]
    key = v.text("key")
    if not verify and v.text("method") == "HMAC":
        if not key:
            raise ValueError("Enter an HMAC key.")
        result = hmac.digest(key.encode(), data, alg)
    else:
        result = hashlib.new(alg, data).digest()
    text = result.hex() if v.text("encoding") != "Base64" else base64.b64encode(result).decode()
    if verify and v.text("expected").strip():
        expected = v.text("expected").strip().lower()
        if not re.fullmatch(r"[a-f0-9]+", expected):
            raise ValueError("Enter a hexadecimal checksum.")
        return {
            "text": text,
            **table(
                ["Verification", "Digest"],
                [["Match" if hmac.compare_digest(text, expected) else "Mismatch", v.text("algorithm")]],
            ),
        }
    return text


def encode64(v):
    data = v.bytes()
    encoded = (base64.urlsafe_b64encode if v.text("alphabet") == "URL-safe" else base64.b64encode)(
        data
    ).decode()
    if v.text("output") == "Data URL":
        return data_uri(v.files[0].media.split(";")[0] if v.files else "text/plain", data)
    return encoded


def decode64(v):
    raw = v.text().strip()
    media = "application/octet-stream"
    if raw.lower().startswith("data:"):
        head, sep, raw = raw.partition(",")
        if not sep or not head.lower().endswith(";base64"):
            raise ValueError("Enter a Base64 data URL.")
        media = head[5:].split(";")[0] or "application/octet-stream"
        raw = unquote(raw)
    raw = "".join(raw.split())
    try:
        data = base64.b64decode(raw + "=" * (-len(raw) % 4), altchars=b"-_", validate=True)
    except (ValueError, binascii.Error) as e:
        raise ValueError("Invalid Base64 data.") from e
    if v.text("output") == "File":
        name = Path(v.text("name").replace("\\", "/")).name or "decoded.bin"
        return Download(
            name, data, media if re.fullmatch(r"[\w.+-]+/[\w.+-]+", media) else "application/octet-stream"
        )
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        raise ValueError("The decoded bytes are not UTF-8 text. Select File to download them.") from None


def hex_view(v):
    blob = v.file().content
    offset = v.number("offset", 0, max(0, len(blob)), integer=True)
    q = v.text("find")
    note = f"{len(blob):,} bytes"
    if q:
        needle = bytes.fromhex(q) if v.text("search") == "Hex" else q.encode()
        if not needle:
            raise ValueError("Enter bytes to search for.")
        found = blob.find(needle, offset)
        if found < 0:
            return {"text": "No match at or after the specified offset."}
        offset = found
        note += f" · match at byte {found}"
    window = v.number("window", 1, 4096, integer=True)
    rows = []
    for start in range(offset, min(len(blob), offset + window), 16):
        chunk = blob[start : min(start + 16, offset + window)]
        rows.append(
            [f"{start:08X}", chunk.hex(" ").upper(), "".join(chr(b) if 32 <= b < 127 else "." for b in chunk)]
        )
    if offset < len(blob):
        note += f"\nAt {offset}: uint8 {blob[offset]}"
        for length in (2, 4):
            if offset + length <= len(blob):
                b = blob[offset : offset + length]
                note += f"\nuint{length * 8} · little-endian {int.from_bytes(b, 'little')} · big-endian {int.from_bytes(b, 'big')}"
    return {**table(["Offset", "Hex", "ASCII"], rows), "text": note}


def tokens(v, decode=False):
    key = v.text("key")
    if decode:
        raw = v.text().strip()
        try:
            header = jwt.get_unverified_header(raw)
            payload = jwt.decode(raw, options={"verify_signature": False})
            verification = "Decoded only"
            if key:
                if header.get("alg") not in ("HS256", "HS384", "HS512"):
                    raise ValueError("Optional signature checking here accepts HMAC tokens.")
                jwt.decode(
                    raw,
                    key,
                    algorithms=[header["alg"]],
                    options={
                        "verify_aud": False,
                        "verify_exp": False,
                        "verify_nbf": False,
                        "verify_iat": False,
                    },
                )
                verification = "HMAC signature verified"
            return pretty({"header": header, "claims": payload, "signature": verification})
        except jwt.PyJWTError as exc:
            raise ValueError(str(exc)) from exc
    alg = v.text("algorithm")
    claims = v.json()
    if not isinstance(claims, dict):
        raise ValueError("JWT claims must be a JSON object.")
    if not key:
        raise ValueError("Enter your signing secret or PEM private key.")
    if alg == "HS256" and len(key.encode()) < 32:
        raise ValueError("Use an HMAC key of at least 32 UTF-8 bytes.")
    try:
        return jwt.encode(
            claims, key, algorithm=alg, headers={"kid": v.text("kid")} if v.text("kid") else None
        )
    except (jwt.PyJWTError, TypeError, ValueError) as exc:
        raise ValueError(f"Could not sign with {alg}: {exc}") from exc


def random_chars(v):
    alphabet = v.text("alphabet")
    if not alphabet or len(set(alphabet)) != len(alphabet):
        raise ValueError("Use a nonempty alphabet with distinct characters.")
    length = v.number("length", 1, 4096, integer=True)
    count = v.number("count", 1, 1000, integer=True)
    if length * count > 100000:
        raise ValueError("Generate at most 100,000 characters in a batch.")
    return "\n".join("".join(secrets.choice(alphabet) for _ in range(length)) for _ in range(count))


def secret(v):
    raw = secrets.token_bytes(v.number("bytes", 16, 256, integer=True))
    return {
        "Hex": raw.hex(),
        "Base64": base64.b64encode(raw).decode(),
        "Base64URL": base64.urlsafe_b64encode(raw).decode().rstrip("="),
    }[v.text("encoding")]


def totp_code(key, step, digits, algorithm, when):
    counter = int(when) // step
    digest = hmac.digest(key, struct.pack(">Q", counter), algorithm)
    index = digest[-1] & 15
    return str((int.from_bytes(digest[index : index + 4], "big") & 0x7FFFFFFF) % (10**digits)).zfill(digits)


def totp(v):
    raw = v.text().strip()
    if not raw:
        return "Enter a Base32 secret or a TOTP provisioning URI."
    algorithm = v.text("algorithm")
    digits = int(v.text("digits"))
    step = v.number("period", 1, 300, integer=True)
    label = v.text("label") or "Account"
    issuer = v.text("issuer")
    if raw.lower().startswith("otpauth://"):
        url = urlsplit(raw)
        params = parse_qs(url.query)
        if url.hostname != "totp":
            raise ValueError("Use a time-based TOTP provisioning URI.")
        raw = params.get("secret", [""])[0]
        algorithm = params.get("algorithm", [algorithm])[0].upper()
        digits = int(params.get("digits", [digits])[0])
        step = int(params.get("period", [step])[0])
        label = unquote(url.path.lstrip("/"))
        issuer = params.get("issuer", [issuer])[0]
    if algorithm not in ("SHA1", "SHA256", "SHA512") or digits not in (6, 8) or not 1 <= step <= 300:
        raise ValueError("Use SHA1, SHA256 or SHA512, 6 or 8 digits, and a period from 1 to 300 seconds.")
    clean = "".join(raw.upper().split()).rstrip("=")
    try:
        key = base64.b32decode(clean + "=" * (-len(clean) % 8))
    except binascii.Error:
        raise ValueError("Invalid Base32 secret.") from None
    if not key:
        raise ValueError("The secret is empty.")
    uri = (
        "otpauth://totp/"
        + quote(label, safe="")
        + "?"
        + urlencode(
            {"secret": clean, "issuer": issuer, "algorithm": algorithm, "digits": digits, "period": step}
        )
    )
    now = int(time.time())
    result = {
        "text": totp_code(key, step, digits, algorithm.lower(), now),
        **table(["Account", "Seconds remaining"], [[label, step - now % step]]),
    }
    if v.text("qr") == "Show setup QR":
        buf = io.BytesIO()
        qrcode.make(uri, image_factory=SvgPathImage).save(buf)
        result["image"] = data_uri("image/svg+xml", buf.getvalue())
    return result


def ssh(v):
    algorithm = v.text("type")
    key = (
        ed25519.Ed25519PrivateKey.generate()
        if algorithm == "Ed25519"
        else rsa.generate_private_key(public_exponent=65537, key_size=int(algorithm.split()[-1]))
    )
    passwd = v.text("passphrase")
    encryption = (
        serialization.BestAvailableEncryption(passwd.encode()) if passwd else serialization.NoEncryption()
    )
    private = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.OpenSSH, encryption)
    public = key.public_key().public_bytes(serialization.Encoding.OpenSSH, serialization.PublicFormat.OpenSSH)
    comment = v.text("comment").strip()
    if any(c in comment for c in "\r\n\0"):
        raise ValueError("Use a one-line key comment.")
    base = "id_ed25519" if algorithm == "Ed25519" else "id_rsa"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, contents, mode in [
            (base, private, 0o600),
            (base + ".pub", public + (b" " + comment.encode() if comment else b"") + b"\n", 0o644),
        ]:
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = (0o100000 | mode) << 16
            z.writestr(info, contents)
    return Download(base + ".zip", buf.getvalue(), "application/zip")


TOOLS = [
    Tool(
        "file-hash",
        "File Hash / Checksum",
        lambda v: digest(v, True),
        [upload(), HASH, f("expected", "Expected hex digest (optional)")],
        "Hash file",
    ),
    Tool(
        "hash-generator",
        "Hash Generator",
        digest,
        [
            TEXT,
            FILE,
            HASH,
            choice("method", "Operation", ["Hash", "HMAC"]),
            f("key", "HMAC key", "password"),
            choice("encoding", "Output", ["Hex", "Base64"]),
        ],
        "Calculate",
    ),
    Tool(
        "base64",
        "Base64 Encoder",
        encode64,
        [
            TEXT,
            FILE,
            choice("alphabet", "Alphabet", ["Standard", "URL-safe"]),
            choice("output", "Output", ["Base64", "Data URL"]),
        ],
        "Encode",
    ),
    Tool(
        "base64-decode",
        "Base64 Decoder",
        decode64,
        [
            area("Base64 or data URL", "SGVsbG8="),
            choice("output", "Decode to", ["UTF-8 text", "File"]),
            f("name", "Output filename", default="decoded.bin"),
        ],
        "Decode",
    ),
    Tool(
        "hex-viewer",
        "Hex Viewer",
        hex_view,
        [
            upload(),
            f("offset", "Start offset (decimal)", "number", 0),
            f("window", "Bytes to show", "number", 256),
            f("find", "Find (optional)"),
            choice("search", "Find as", ["Hex", "UTF-8"]),
        ],
        "Inspect bytes",
    ),
    Tool(
        "jwt-decoder",
        "JWT Decoder",
        lambda v: tokens(v, True),
        [area("JWT"), f("key", "Optional HMAC verification secret", "password")],
        "Decode",
    ),
    Tool(
        "jwt-generator",
        "JWT Generator / Signer",
        tokens,
        [
            area("Claims JSON", '{"sub":"example"}'),
            choice("algorithm", "Signing algorithm", ["HS256", "RS256", "PS256", "ES256", "EdDSA"]),
            area("Signing key (secret or PEM)", "", "key"),
            f("kid", "Key ID (optional)"),
        ],
        "Sign token",
    ),
    Tool(
        "uuid-generator",
        "UUID Generator",
        lambda v: "\n".join(
            str((uuid.uuid4 if v.text("version") == "v4" else uuid.uuid7)())
            for _ in range(v.number("count", 1, 1000, integer=True))
        ),
        [choice("version", "UUID version", ["v4", "v7"]), COUNT],
        "Generate",
    ),
    Tool(
        "nanoid-generator",
        "Nano ID Generator",
        random_chars,
        [f("alphabet", "Alphabet", default=ALPHABET + "_-"), f("length", "Length", "number", 21), COUNT],
        "Generate IDs",
    ),
    Tool(
        "random-string",
        "Random String Generator",
        random_chars,
        [f("alphabet", "Alphabet", default=ALPHABET), f("length", "Length", "number", 32), COUNT],
        "Generate strings",
    ),
    Tool(
        "secret-generator",
        "Secret Key Generator",
        secret,
        [
            f("bytes", "Random bytes", "number", 32),
            choice("encoding", "Output", ["Hex", "Base64", "Base64URL"]),
        ],
        "Generate secret",
    ),
    Tool(
        "totp-generator",
        "2FA Code Generator (TOTP)",
        totp,
        [
            f("input", "Base32 secret or otpauth URI", "password"),
            f("label", "Account label", default="Account"),
            f("issuer", "Issuer"),
            choice("algorithm", "Digest", ["SHA1", "SHA256", "SHA512"]),
            choice("digits", "Digits", ["6", "8"]),
            f("period", "Period in seconds", "number", 30),
            choice("qr", "Provisioning", ["Code only", "Show setup QR"]),
        ],
        "Show code",
        live=True,
        refresh=1,
    ),
    Tool(
        "ssh-key-generator",
        "SSH Key Generator",
        ssh,
        [
            choice("type", "Key type", ["Ed25519", "RSA 2048", "RSA 3072", "RSA 4096"]),
            f("passphrase", "Private key passphrase (optional)", "password"),
            f("comment", "Public key comment"),
        ],
        "Generate SSH key pair",
    ),
]
