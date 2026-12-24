import pytest
from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.developer.packs.text_cases import GROUP, TOOLS

BY = {t.slug: t for t in TOOLS}
EXPECTED = [
    "camel-case",
    "pascal-case",
    "snake-case",
    "kebab-case",
    "slug-generator",
    "constant-case",
    "dot-case",
    "path-case",
    "lowercase",
    "uppercase",
    "title-case",
    "sentence-case",
    "whitespace-visualizer",
]


def run(slug, **values):
    tool = BY[slug]
    return tool.run(tool.inputs(values))


def test_catalog_group():
    catalog = TestClient(app).get("/api/developer/tools").json()
    assert sorted(t["id"] for t in catalog if t["group"] == GROUP) == sorted(EXPECTED)


@pytest.mark.parametrize(
    ("slug", "expected"),
    [
        ("camel-case", "httpServer42Id"),
        ("pascal-case", "HttpServer42Id"),
        ("snake-case", "http_server_42_id"),
        ("kebab-case", "http-server-42-id"),
        ("constant-case", "HTTP_SERVER_42_ID"),
        ("dot-case", "http.server.42.id"),
        ("path-case", "http/server/42/id"),
        ("slug-generator", "http-server-42-id"),
    ],
)
def test_identifier_boundaries(slug, expected):
    assert run(slug, input="HTTPServer42 ID") == expected


def test_unicode_and_prose():
    assert run("uppercase", input="Straße") == "STRASSE"
    assert run("title-case", input="don't STOP") == "Don't Stop"
    assert run("sentence-case", input="HELLO! SECOND.") == "Hello! Second."
    marks = run("whitespace-visualizer", input="a\u00a0b\tc")
    assert "U+00A0" in str(marks["rows"]) and "⇥" in marks["text"]
