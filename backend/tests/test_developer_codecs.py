import pytest
from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.developer.packs.codecs import GROUP, TOOLS

BY = {t.slug: t for t in TOOLS}
EXPECTED = [
    "hex-encoder",
    "hex-decoder",
    "binary-converter",
    "ascii-converter",
    "octal-converter",
    "unicode-converter",
    "code-point-converter",
    "base32-encoder",
    "rot13",
    "morse-code",
    "unicode-inspector",
    "html-entities",
    "html-decode",
]


def run(slug, **values):
    tool = BY[slug]
    return tool.run(tool.inputs(values))


def test_catalog_group():
    catalog = TestClient(app).get("/api/developer/tools").json()
    assert sorted(t["id"] for t in catalog if t["group"] == GROUP) == sorted(EXPECTED)


@pytest.mark.parametrize(
    "slug",
    [
        "binary-converter",
        "octal-converter",
        "ascii-converter",
        "unicode-converter",
        "code-point-converter",
        "base32-encoder",
    ],
)
def test_encoding_round_trip(slug):
    original = "Hello 😀\x00"
    encoded = run(slug, input=original, direction="Encode")
    assert run(slug, input=encoded, direction="Decode") == original


def test_literal_entities_and_byte_validation():
    assert run("html-decode", input=run("html-entities", input='<b>&"')) == '<b>&"'
    assert run("hex-decoder", input=run("hex-encoder", input="café")) == "café"
    assert run("morse-code", input=run("morse-code", input="SOS TEST"), direction="Decode") == "SOS TEST"
    with pytest.raises(ValueError):
        run("hex-decoder", input="abc")
