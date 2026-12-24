import json

import pytest
from bs4 import BeautifulSoup
from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.catalog.packs.text import TOOLS
from pdfer.catalog.packs.text.unicode_styles import STYLES

BY = {t.slug: t for t in TOOLS}
EXPECTED = set(
    "reverse-lines extract-mentions lorem-ipsum line-numbers markdown-to-html html-to-markdown markdown-toc markdown-link-extractor markdown-formatter duplicate-word-finder repeated-phrase-finder shuffle-lines remove-extra-spaces smart-quotes extract-numbers extract-phone-numbers sentence-counter paragraph-counter fancy-text-generator bold-text-generator italic-text-generator cursive-text-generator strikethrough-text upside-down-text small-caps-text bubble-text fancy-to-plain-text".split()
)


def run(slug, text, **fields):
    tool = BY[slug]
    return tool.run(tool.inputs({"input": text, **fields}))


def test_inventory():
    assert len(BY) == 27 and set(BY) == EXPECTED
    browser = set("markdown-editor markdown-preview text-cleaner text-analyzer character-counter reading-time "
                  "remove-duplicate-lines sort-lines remove-empty-lines extract-urls extract-emails extract-hashtags "
                  "trim-whitespace strip-html-tags line-counter".split())
    assert {
        r["id"] for r in TestClient(app).get("/api/catalog/tools").json() if r["group"] == "Text"
    } == EXPECTED | browser


@pytest.mark.parametrize("entry", TOOLS, ids=lambda t: t.slug)
def test_each_normal_endpoint(entry):
    r = TestClient(app).post("/api/catalog/" + entry.slug, data={"values": "{}"})
    if entry.run is None:
        assert r.status_code == 400
    else:
        assert r.status_code == 200 and any(k in r.json() for k in ("text", "rows"))


def test_line_actions_keep_empty_records_and_line_endings():
    original = "one\r\n\r\nthree\r\n"
    assert run("reverse-lines", original) == "three\r\n\r\none\r\n"
    numbered = run("line-numbers", original, start="8", separator="Tab")
    assert numbered == "8\tone\r\n9\t\r\n10\tthree\r\n"
    assert run("line-numbers", numbered, direction="Remove", separator="Tab") == original
    assert sorted(run("shuffle-lines", original).splitlines()) == sorted(original.splitlines())
    assert run("remove-extra-spaces", " a   b\nc  d") == " a b\nc d"
    assert run("smart-quotes", "‘One’ “two”") == """'One' "two\""""


def test_extractors_and_counts_use_meaningful_units():
    assert run("extract-numbers", "x -12.5e-3, +2 and 1,000") == "-12.5e-3\n+2\n1,000"
    assert (
        run("extract-mentions", "Contact me@domain.test or @alex and @alex", duplicates="Unique only")
        == "@alex"
    )
    assert (
        run("extract-phone-numbers", "On 2026-05-06 call +1 (604) 555-0150 ext 4.")
        == "+1 (604) 555-0150 ext 4"
    )
    assert run("duplicate-word-finder", "The the cat ate the food.")["rows"][0] == ["The", 3, 1]
    assert ["field notes", 2] in run("repeated-phrase-finder", "field notes; FIELD notes")["rows"]
    assert dict(run("sentence-counter", "Dr. Lee arrived. Is that all? Yes!")["rows"])["Sentences"] == 3
    p = run("paragraph-counter", "One word.\r\nwrapped here.\r\n\r\nNext.")
    assert [r[1] for r in p["rows"]] == [4, 1]
    assert len(run("lorem-ipsum", "", unit="Words", count="37").split()) == 37


def test_markdown_semantics_links_and_anchor_collisions():
    text = '# A\n# A\n# A-1\n\n## Café & tea\n\n[Notes][x] ![Sketch](photo.png)\n\n[x]: /report "Local"\n\n```\n# Not a heading\n```\n'
    toc = run("markdown-toc", text)
    assert "(#a)" in toc and "(#a-1)" in toc and "(#a-1-1)" in toc and "(#café--tea)" in toc
    assert "Not a heading" not in toc
    links = run("markdown-link-extractor", text)["rows"]
    assert (
        ["Links", "Notes", "/report", "Local"] in links
        and ["Images", "Sketch", "photo.png", ""] in links
        and ["References", "X", "/report", "Local"] in links
    )
    html = run(
        "markdown-to-html",
        "|a|b|\n|-|-|\n|1|2|\n\n<script>0</script>\n\n![map](https://example.test/image.png)",
    )
    dom = BeautifulSoup(html, "html.parser")
    assert dom.find("table") and dom.find("script") is None and dom.find("img") is None
    body = run("markdown-to-html", "# A", output="Standalone HTML file")
    assert body.name.endswith(".html") and b"Content-Security-Policy" in body.data
    result = run(
        "html-to-markdown",
        '<h1>Title</h1><p>Use <strong>bold</strong> and <a href="/local">local</a>.</p><script>secretCode</script>',
    )
    assert (
        "# Title" in result
        and "**bold**" in result
        and "[local](/local)" in result
        and "secretCode" not in result
    )


def test_unicode_styles_real_glyphs_and_plain_conversion():
    assert len(STYLES) == 30 and len(run("fancy-text-generator", "Type 09")["rows"]) == 30
    for tool in (
        "bold-text-generator",
        "italic-text-generator",
        "cursive-text-generator",
        "bubble-text",
        "strikethrough-text",
    ):
        output = run(tool, "Hello 24")
        assert output != "Hello 24"
        assert run("fancy-to-plain-text", output) == "Hello 24"
    assert (
        run("fancy-to-plain-text", run("upside-down-text", "hello"), direction="Upside-down text") == "hello"
    )
    assert run("small-caps-text", "ABC") == "ᴀʙᴄ"


def test_markdown_file_upload_default_escaping_and_gfm_addresses():
    client = TestClient(app)
    data = {"values": json.dumps({"output": "Standalone HTML file"})}
    response = client.post(
        "/api/catalog/markdown-to-html",
        data=data,
        files={"files": ("notes.md", "# Café\n\nHello".encode("utf-16"))},
    )
    assert response.status_code == 200 and "notes.html" in response.headers["content-disposition"]
    assert "<h1>Café</h1>" in response.text
    assert r"\<b\>" in run("html-to-markdown", "<p>&lt;b&gt;literal&lt;/b&gt;</p>")
    rows = run(
        "markdown-link-extractor",
        "See https://example.test/a, www.example.test and a@example.test. Skip "
        + chr(96)
        + "https://skip.test"
        + chr(96),
    )["rows"]
    assert [entry[2] for entry in rows] == [
        "https://example.test/a",
        "http://www.example.test",
        "mailto:a@example.test",
    ]
