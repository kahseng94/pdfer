import pytest
from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.developer.packs.http_tools import GROUP, TOOLS

BY = {t.slug: t for t in TOOLS}
EXPECTED = [
    "url-parser",
    "url-cleaner",
    "utm-cleaner",
    "query-string-builder",
    "query-string-parser",
    "utm-builder",
    "http-client",
    "curl-converter",
    "curl-generator",
    "fetch-generator",
    "axios-generator",
    "httpie-generator",
    "http-headers-reference",
]


def run(slug, **values):
    tool = BY[slug]
    return tool.run(tool.inputs(values))


def test_catalog_group():
    catalog = TestClient(app).get("/api/developer/tools").json()
    assert sorted(t["id"] for t in catalog if t["group"] == GROUP) == sorted(EXPECTED)


def test_requests_are_translated_as_data():
    cmd = run(
        "curl-generator",
        url="https://example.test/one",
        method="POST",
        body='{"name":"O\'Neil"}',
        headers="X-Note: two words",
    )
    for lang in ("fetch", "Axios", "Python", "Go", "PHP", "HTTPie"):
        result = run("curl-converter", input=cmd, language=lang)
        assert "https://example.test/one" in result and "X-Note" in result and "Neil" in result
    assert (
        run("url-cleaner", url="https://example.test/a?x=%2f&x=2&utm_source=s&fbclid=1#frag")
        == "https://example.test/a?x=%2f&x=2#frag"
    )
    assert "fbclid=1" in run("utm-cleaner", url="https://example.test/?utm_source=s&fbclid=1")
    assert run("query-string-parser", input="?a=1&a=2&blank=")["rows"] == [
        ["a", "1"],
        ["a", "2"],
        ["blank", ""],
    ]
    assert run("query-string-builder", input='[["x","a b"],["x","+"]]') == "?x=a+b&x=%2B"
    with pytest.raises(ValueError):
        run("curl-converter", input="curl --unsupported example.test")
