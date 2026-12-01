import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pdfer.api import app
from pdfer.developer.packs.graphics import GROUP, TOOLS

BY = {t.slug: t for t in TOOLS}
EXPECTED = [
    "favicon-generator",
    "app-icon-generator",
    "sprite-sheet-generator",
    "placeholder-image",
    "image-to-base64",
    "color-tools",
    "contrast-checker",
    "clamp-generator",
    "px-to-rem",
    "viewport-calculator",
    "grid-calculator",
    "golden-ratio",
    "code-to-image",
]


def run(slug, **values):
    tool = BY[slug]
    return tool.run(tool.inputs(values))


def test_catalog_group():
    catalog = TestClient(app).get("/api/developer/tools").json()
    assert sorted(t["id"] for t in catalog if t["group"] == GROUP) == sorted(EXPECTED)


def test_colors_and_layout():
    rgb = dict(run("color-tools", input="oklch(0.62796 0.25768 29.23)")["rows"])
    assert rgb["HEX"] == "#ff0000"
    assert run("contrast-checker", fg="#000000", bg="#ffffff")["text"] == "21.00:1"
    assert dict(run("px-to-rem", value="24", root="16")["rows"])["rem"] == "1.5rem"
    assert dict(run("grid-calculator", value="27", step="8")["rows"])["Nearest"] == 24
    assert run("clamp-generator").startswith("clamp(")
    with pytest.raises(ValueError):
        run("placeholder-image", width="9000", height="9000")


def test_image_packs_are_usable():
    from pdfer.developer.model import FileInput

    buf = io.BytesIO()
    Image.new("RGBA", (12, 8), (40, 70, 100, 128)).save(buf, "PNG")
    files = [FileInput("frame.png", buf.getvalue(), "image/png")] * 2
    result = BY["sprite-sheet-generator"].run(BY["sprite-sheet-generator"].inputs({}, files))
    with zipfile.ZipFile(io.BytesIO(result.data)) as z:
        frames = json.loads(z.read("sprites.json"))
        assert set(frames) == {"frame", "frame-2"}
        with Image.open(io.BytesIO(z.read("sprites.png"))) as im:
            assert im.size == (26, 8)
    result = run("favicon-generator", letter="P")
    with zipfile.ZipFile(io.BytesIO(result.data)) as z:
        with Image.open(io.BytesIO(z.read("favicon.ico"))) as im:
            assert (32, 32) in im.ico.sizes()
