import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from pdfer.api import app
from pdfer.catalog.packs.design import TOOLS
from pdfer.developer.model import FileInput

BY = {tool.slug: tool for tool in TOOLS}
EXPECTED = set(
    """
color-blindness-simulator background-generator mesh-gradient-generator pattern-generator noise-texture-generator
css-pattern-generator gradient-generator palette-generator css-shadow border-radius font-pairing font-inspector
svg-inspector text-shadow-generator glassmorphism-generator neumorphism-generator neo-brutalism-generator
css-button-generator css-blob-generator css-noise-generator svg-tools svg-to-png svg-optimizer type-scale spacing-calculator
""".split()
)


def run(slug, files=(), **settings):
    t = BY[slug]
    return t.run(t.inputs({k: str(v) for k, v in settings.items()}, files))


def test_complete_category():
    assert set(BY) == EXPECTED
    response = TestClient(app).get("/api/catalog/tools")
    assert {item["id"] for item in response.json() if item["group"] == "Design"} == EXPECTED


@pytest.mark.parametrize("slug", sorted(EXPECTED))
def test_design_entry_points(slug):
    response = TestClient(app).post("/api/catalog/" + slug, data={"values": "{}"})
    if BY[slug].run is None:
        assert response.status_code == 400 and "workspace" in response.json()["detail"]
        return
    assert response.status_code == 200, response.text[:180] if not response.is_success else ""
    if response.headers["content-type"].startswith("image/"):
        with Image.open(io.BytesIO(response.content)) as output:
            assert min(output.size) > 0
    else:
        assert {"text", "rows", "image"}.intersection(response.json())


@pytest.mark.parametrize("kind", ["Mesh", "Linear gradient", "Radial gradient", "Pattern", "Noise"])
def test_wallpaper_modes_produce_actual_full_size_artwork(kind):
    data = run("background-generator", kind=kind, width=91, height=59, seed=42).data
    assert data == run("background-generator", kind=kind, width=91, height=59, seed=42).data
    with Image.open(io.BytesIO(data)) as im:
        assert im.size == (91, 59)
        assert len(set(im.get_flattened_data())) > 1


@pytest.mark.parametrize(
    "kind", ["Dots", "Grid", "Stripes", "Diagonal stripes", "Waves", "Checks", "Diamonds"]
)
def test_geometry_tiles_repeat_seamlessly_and_have_matching_css_dimensions(kind):
    answer = run("pattern-generator", pattern=kind, width=93, height=77, spacing=20, stroke=3)
    with Image.open(io.BytesIO(answer.data)) as im:
        tile = im.crop((0, 0, 20, 20))
        assert tile.tobytes() == im.crop((20, 40, 40, 60)).tobytes()
        assert len(set(tile.get_flattened_data())) > 1
    css = run("css-pattern-generator", pattern=kind, spacing=20, stroke=3)
    assert css["cssPreview"]["styles"]["backgroundSize"] == "20px 20px" and "background-image:" in css["text"]


def test_gradient_stops_and_palette_math():
    stop = run("gradient-generator", stops="#ff0000 0%\n#00ff00\n#0000ff 100%", kind="Conic", angle=50)
    assert "conic-gradient(from 50deg" in stop["text"] and "#00ff00 50%" in stop["text"]
    with pytest.raises(ValueError):
        run("gradient-generator", stops="#eeeeee 75%\n#222222 10%")
    rows = run("palette-generator", base="#ff0000", harmony="Complementary")["rows"]
    assert [row[1] for row in rows] == ["#ff0000", "#00ffff"]
    scale = run("palette-generator", base="#ff0000", harmony="Shades", count=5)
    assert scale["rows"][-1][1] == "#000000" and "--palette-5" in scale["text"]


def test_css_controls_produce_the_values_used_in_previews():
    radius = run("border-radius", tl=2, tr=4, br=6, bl=8)
    assert radius["cssPreview"]["styles"]["borderRadius"] == "2px 4px 6px 8px"
    shadow = run("css-shadow", layers="2 4 6 -1 #202020 60\n0 1 2 0 #ff0000 50 inset")
    assert "inset 0px 1px 2px 0px" in shadow["cssPreview"]["styles"]["boxShadow"]
    with pytest.raises(ValueError):
        run("css-shadow", layers="0 0 -3 0 #000000 40")
    button = run("css-button-generator", mode="Neo-brutal", label="Save")
    assert (
        button["cssPreview"]["label"] == "Save" and ":hover" in button["text"] and ":active" in button["text"]
    )
    assert "backdrop-filter: blur(14px)" in run("glassmorphism-generator", blur=14)["text"]
    assert "inset" in run("neumorphism-generator", mode="Pressed")["cssPreview"]["styles"]["boxShadow"]
    assert run("css-blob-generator", seed=123)["text"] != run("css-blob-generator", seed=124)["text"]
    assert "data:image/svg+xml," in run("css-noise-generator")["text"]


def test_svg_parser_reports_structure_and_flags_as_text():
    data = b'<svg xmlns="http://www.w3.org/2000/svg" width="20" height="12" viewBox="0 0 20 12"><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><image href="https://example.invalid/art.png"/><script type="application/json">{}</script></svg>'
    info = run("svg-inspector", [FileInput("art.svg", data, "image/svg+xml")])
    assert "viewBox: 0 0 20 12" in info["text"] and "Width: 20" in info["text"]
    assert "External reference (1)" in info["text"] and "script element (1)" in info["text"]
    assert ["linearGradient", 1] in info["rows"]
    with pytest.raises(ValueError):
        run("svg-inspector", input="<html/>")


def test_vision_palette_and_image_modes():
    value = run("color-blindness-simulator", colors="#ff0000\n#ffffff", vision="Achromatopsia")
    assert value["rows"] == [["#ff0000", "#7f7f7f"], ["#ffffff", "#ffffff"]]
    data = io.BytesIO()
    Image.new("RGBA", (4, 3), (255, 0, 0, 80)).save(data, "PNG")
    out = run(
        "color-blindness-simulator",
        [FileInput("red.png", data.getvalue(), "image/png")],
        vision="Achromatopsia",
        view="Original and simulation",
    )
    with Image.open(io.BytesIO(out.data)) as im:
        assert (
            im.size == (8, 3)
            and im.getpixel((2, 1)) == (255, 0, 0, 80)
            and im.getpixel((6, 1)) == (127, 127, 127, 80)
        )
