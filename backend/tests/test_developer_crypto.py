import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.developer.packs.crypto_files import GROUP, TOOLS

BY = {t.slug: t for t in TOOLS}
EXPECTED = [
    "file-hash",
    "hash-generator",
    "jwt-decoder",
    "jwt-generator",
    "totp-generator",
    "ssh-key-generator",
    "random-string",
    "secret-generator",
    "uuid-generator",
    "nanoid-generator",
    "hex-viewer",
    "base64",
    "base64-decode",
]


def run(slug, **values):
    tool = BY[slug]
    return tool.run(tool.inputs(values))


def test_catalog_group():
    catalog = TestClient(app).get("/api/developer/tools").json()
    assert sorted(t["id"] for t in catalog if t["group"] == GROUP) == sorted(EXPECTED)


def test_secret_formats_and_standards():
    import hashlib

    import jwt
    from cryptography.hazmat.primitives import serialization

    from pdfer.developer.packs.crypto_files import totp_code

    assert totp_code(b"12345678901234567890", 30, 8, "sha1", 59) == "94287082"
    assert run("hash-generator", input="abc") == hashlib.sha256(b"abc").hexdigest()
    key = "a" * 32
    token = run("jwt-generator", input='{"sub":"demo"}', key=key)
    assert jwt.decode(token, key, algorithms=["HS256"]) == {"sub": "demo"}
    assert json.loads(run("jwt-decoder", input=token, key=key))["signature"] == "HMAC signature verified"
    with pytest.raises(ValueError):
        run("jwt-decoder", input=token, key="b" * 32)
    zipped = run("ssh-key-generator", type="Ed25519", passphrase="test password")
    with zipfile.ZipFile(io.BytesIO(zipped.data)) as z:
        private = serialization.load_ssh_private_key(z.read("id_ed25519"), b"test password")
        assert private.public_key().public_bytes(
            serialization.Encoding.OpenSSH, serialization.PublicFormat.OpenSSH
        ) in z.read("id_ed25519.pub")
    assert run("base64-decode", input=run("base64", input="café")) == "café"
    assert len(bytes.fromhex(run("secret-generator"))) == 32
