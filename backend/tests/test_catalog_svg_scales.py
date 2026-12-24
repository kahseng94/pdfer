import pytest
from lxml import etree

from pdfer.catalog.packs.design import TOOLS

BY = {t.slug: t for t in TOOLS}


def run(slug, **settings):
    tool = BY[slug]
    return tool.run(tool.inputs(settings))


def test_clean_vector_keeps_local_paint_and_text_but_discards_external_resources_and_editor_data():
    markup = """<svg xmlns="http://www.w3.org/2000/svg" width="2in" viewBox="0 0 100 50">
      <style>.ink {fill:url(#p);stroke:url(https://example.invalid/ink)}</style>
      <defs><linearGradient id="p"><stop offset="1" stop-color="red"/></linearGradient></defs>
      <metadata>editor</metadata><g/><path class="ink" d="M.12345.23456A5 6 0 0110.12345 20.98765"/>
      <text xml:space="preserve">a <tspan>b</tspan> c</text>
      </svg>"""
    data = run("svg-optimizer", input=markup, precision="2")
    doc = etree.fromstring(data["text"].encode())
    assert data["width"] == 192 and data["height"] == 96
    assert data["viewBox"] == "0 0 100 50" and "url(#p)" in data["text"]
    assert (
        "example.invalid" not in data["text"] and "metadata" not in data["text"] and "<g" not in data["text"]
    )
    assert doc.find("{*}path").get("d") == "M0.12 0.23A5 6 0 0 1 10.12 20.99"
    assert "".join(doc.find("{*}text").itertext()) == "a b c"
    with pytest.raises(ValueError, match="root"):
        run("svg-tools", input="<html/>")


def test_named_type_and_spacing_tokens_use_the_chosen_root():
    scale = run("type-scale", root="20", base="16", preset="Custom", ratio="1.5", up="2", down="1")
    assert "--text-lg: 1.2rem" in scale["text"] and scale["rows"][0][0] == "--text-sm"
    space = run("spacing-calculator", base="4", root="20", steps="0.5, 1, 2, 2")
    assert ["--space-0-5", 2, 0.1] in space["rows"] and space["text"].count("--space-2:") == 1
