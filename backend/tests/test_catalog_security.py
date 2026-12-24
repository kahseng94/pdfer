import json

from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.catalog.packs.security import eff_words


def test_passphrases_use_the_complete_local_wordlist():
    client = TestClient(app)
    scope = {r["id"] for r in client.get("/api/catalog/tools").json() if r["group"] == "Security"}
    assert scope == {"encrypt-text", "decrypt-text", "encrypt-file", "decrypt-file", "passphrase-generator",
                     "key-pair-generator", "rsa-key-generator", "jwt-inspect", "password-generator", "text-redactor"}
    words = eff_words()
    assert len(set(words)) == 7776 and words[0] == "abacus" and words[-1] == "zoom"
    r = client.post(
        "/api/catalog/passphrase-generator",
        data={
            "values": json.dumps(
                {"quantity": "4", "words": "6", "separator": "Space", "case": "Capitalize words"}
            )
        },
    )
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    data = r.json()
    phrase_lines = data["text"].splitlines()
    assert len(phrase_lines) == 4
    assert all(
        len(p.split()) == 6 and all(w == w.capitalize() and w.lower() in words for w in p.split())
        for p in phrase_lines
    )
    assert dict(data["rows"])["Entropy per phrase"] == "77.5 bits"


def test_encryption_secrets_are_handled_only_in_the_browser():
    client = TestClient(app)
    for slug in ("encrypt-text", "decrypt-text", "encrypt-file", "decrypt-file"):
        r = client.post("/api/catalog/" + slug, data={"values": "{}"})
        assert r.status_code == 400
    assert (
        client.post("/api/catalog/passphrase-generator", data={"values": '{"words":"2"}'}).status_code == 400
    )
