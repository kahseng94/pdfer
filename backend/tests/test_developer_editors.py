from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.developer.packs.editors import GROUP, TOOLS

BY = {t.slug: t for t in TOOLS}
EXPECTED = [
    "html-formatter",
    "html-minifier",
    "css-formatter",
    "css-minifier",
    "css-playground",
    "html-playground",
    "javascript-playground",
    "regex-tester",
    "regex-library",
    "regex-escape",
    "regex-splitter",
    "regex-match-extractor",
    "diff-checker",
]


def run(slug, **values):
    tool = BY[slug]
    return tool.run(tool.inputs(values))


def test_catalog_group():
    catalog = TestClient(app).get("/api/developer/tools").json()
    assert sorted(t["id"] for t in catalog if t["group"] == GROUP) == sorted(EXPECTED)


def test_diff_and_whitespace_sensitive_content():
    assert (
        run("diff-checker", input='{"a":1,"b":2}', other='{"b":2,"a":1}', mode="JSON")["text"] == "Identical"
    )
    html = run("html-minifier", input="<div>\n  <p>inline <b>text</b> x</p>\n</div><pre> a  b\n c</pre>")
    assert "<div><p>" in html and "inline <b>text</b> x" in html and "<pre> a  b\n c</pre>" in html
    css = run("css-minifier", input='p { content: "a  b"; width: calc(100% - 2px); /* demo */ }')
    assert '"a  b"' in css and "100% - 2px" in css and "demo" not in css
    assert run("regex-library", input="named capture")["rows"]
