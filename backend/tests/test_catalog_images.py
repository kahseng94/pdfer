import io
import json
import zipfile

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageChops, PngImagePlugin

from pdfer.api import app
from pdfer.catalog.packs.images import TOOLS
from pdfer.developer.model import FileInput

BY = {t.slug: t for t in TOOLS}
EXPECTED = set(
    """
screenshot-studio image-redact image-pixelate image-split color-extractor image-palette image-compare image-watermark
sepia-filter invert-image duotone-generator posterize-image threshold-image emboss-image edge-detection photo-to-sketch
halftone-generator pixel-art-maker colorize-image vignette-effect film-grain blur-image gamma-correction hue-shift
solarize-image image-color-blindness image-border rounded-corners circle-crop browser-mockup macos-window-frame
windows-window-frame phone-mockup laptop-mockup gif-maker green-screen-remover meme-generator add-caption
add-text-to-image image-to-ascii photo-editor image-compress image-convert image-rotate batch-compress
image-combine screenshot-stitch-vertical screenshot-stitch-horizontal contact-sheet image-dimensions
image-filters image-effects image-viewer image-transform batch-crop remove-background remove-white-background signature-extractor
""".split()
)


def raster(w=36, h=24):
    x, y = np.meshgrid(np.arange(w), np.arange(h))
    a = np.dstack(
        ((x * 7) % 256, (y * 13) % 256, ((x + y) * 9) % 256, np.where((x + y) % 8 == 0, 64, 255))
    ).astype(np.uint8)
    return Image.fromarray(a)


def file(image, name="photo.png", meta=False):
    stream = io.BytesIO()
    tags = PngImagePlugin.PngInfo()
    if meta:
        tags.add_text("Comment", "Original image note")
    image.save(stream, "PNG", pnginfo=tags)
    return FileInput(name, stream.getvalue(), "image/png")


def run(slug, images=None, **options):
    t = BY[slug]
    return t.run(t.inputs({k: str(v) for k, v in options.items()}, images or [file(raster())]))


def decoded(answer):
    with Image.open(io.BytesIO(answer.data)) as im:
        return im.convert("RGBA")


def test_complete_category():
    assert set(BY) == EXPECTED
    response = TestClient(app).get("/api/catalog/tools")
    assert {t["id"] for t in response.json() if t["group"] == "Images"} == EXPECTED


@pytest.mark.parametrize("slug", sorted(EXPECTED))
def test_image_entry_points(slug):
    first = file(raster())
    files = [("files", ("sample.png", first.content, "image/png"))]
    if slug in ("image-compare", "gif-maker"):
        files.append(("files", ("other.png", file(Image.new("RGB", (32, 24), "white")).content, "image/png")))
    response = TestClient(app).post("/api/catalog/" + slug, files=files, data={"values": "{}"})
    if BY[slug].run is None:
        assert response.status_code == 400 and "workspace" in response.json()["detail"]
        return
    assert response.status_code == 200, response.text[:180] if not response.is_success else ""
    assert response.headers["cache-control"] == "no-store"
    mime = response.headers["content-type"]
    if mime.startswith("image/"):
        with Image.open(io.BytesIO(response.content)) as im:
            assert min(im.size) > 0
    elif mime == "application/zip":
        with zipfile.ZipFile(io.BytesIO(response.content)) as z:
            assert z.namelist() and z.testzip() is None
    else:
        assert {"text", "rows", "image"}.intersection(response.json())


def test_selected_masks_are_pixel_accurate_and_clear_source_metadata():
    source = raster(20, 20)
    f = file(source, meta=True)
    out = decoded(run("image-redact", [f], regions="[[25,25,50,50]]", ink="#123456"))
    assert out.getpixel((5, 5)) == (0x12, 0x34, 0x56, 255)
    assert out.getpixel((14, 14)) == (0x12, 0x34, 0x56, 255)
    assert out.getpixel((15, 15)) == source.getpixel((15, 15))
    assert "Comment" not in out.info
    crop = decoded(run("image-pixelate", [f], regions="[[0,0,50,50]]", strength="10"))
    assert len(set(crop.crop((0, 0, 10, 10)).get_flattened_data())) == 1
    assert crop.getpixel((10, 10)) == source.getpixel((10, 10))
    for raw in ("[]", "[[101,0,20,20]]", "[[0,0,-1,10]]", '[["bad",0,50,50]]'):
        with pytest.raises(ValueError):
            run("image-redact", [f], regions=raw)


def test_splitter_covers_odd_dimensions_without_seams():
    source = raster(17, 11)
    result = run("image-split", [file(source)], columns=4, rows=3)
    rebuilt = Image.new("RGBA", source.size)
    with zipfile.ZipFile(io.BytesIO(result.data)) as z:
        assert len(z.namelist()) == 12
        for i, name in enumerate(z.namelist()):
            with Image.open(io.BytesIO(z.read(name))) as tile:
                rebuilt.paste(tile, ((i % 4) * 17 // 4, (i // 4) * 11 // 3))
    assert rebuilt.tobytes() == source.tobytes()


def test_palette_weights_and_transparent_input():
    source = Image.new("RGBA", (10, 1), (255, 0, 0, 255))
    source.putpixel((0, 0), (0, 0, 255, 255))
    source.putpixel((1, 0), (0, 255, 0, 0))
    info = run("image-palette", [file(source)], count=2)
    assert info["rows"][0] == ["#FF0000", "255, 0, 0", "88.9%"]
    assert "--color-1: #FF0000" in info["text"] and info["image"].startswith("data:image/png")
    assert run("color-extractor", [file(Image.new("RGBA", (2, 2), (1, 2, 3, 1)))])["rows"][0][0] == "#010203"
    with pytest.raises(ValueError):
        run("color-extractor", [file(Image.new("RGBA", (5, 5)))])


def test_effects_pixels_alpha_and_seed():
    source = raster()
    f = file(source)
    invert = decoded(run("invert-image", [f]))
    for x, y in [(0, 0), (3, 2), (30, 1)]:
        r, g, b, a = source.getpixel((x, y))
        assert invert.getpixel((x, y)) == (255 - r, 255 - g, 255 - b, a)
    gray = decoded(run("threshold-image", [f], threshold=90))
    assert {p[0] for p in gray.get_flattened_data()} == {0, 255}
    gamma = decoded(run("gamma-correction", [f], gamma=1))
    assert gamma.tobytes() == source.tobytes()
    assert run("film-grain", [f], seed=10).data == run("film-grain", [f], seed=10).data
    for slug in (
        "posterize-image",
        "duotone-generator",
        "edge-detection",
        "vignette-effect",
        "hue-shift",
        "image-color-blindness",
        "blur-image",
    ):
        assert decoded(run(slug, [f])).getchannel("A").tobytes() == source.getchannel("A").tobytes()


def test_comparison_honors_alpha_and_tolerance():
    a = Image.new("RGBA", (2, 1), (60, 60, 60, 255))
    a.putpixel((0, 0), (255, 0, 0, 0))
    b = a.copy()
    b.putpixel((0, 0), (0, 255, 0, 0))
    b.putpixel((1, 0), (62, 60, 60, 255))
    assert run("image-compare", [file(a), file(b)])["text"].startswith("1 changed pixels")
    assert run("image-compare", [file(a), file(b)], tolerance=2)["text"].startswith("0 changed pixels")


def test_chroma_keeps_foreground_alpha_and_frame_geometry():
    source = Image.new("RGBA", (3, 1), (0, 255, 0, 255))
    source.putpixel((1, 0), (255, 0, 0, 160))
    source.putpixel((2, 0), (80, 145, 85, 255))
    out = decoded(run("green-screen-remover", [file(source)], threshold=20, softness=80, spill=100))
    assert out.getpixel((0, 0))[3] == 0 and out.getpixel((1, 0)) == (255, 0, 0, 160)
    assert 0 < out.getpixel((2, 0))[3] < 255 and out.getpixel((2, 0))[1] < 145
    original = raster(80, 60)
    circle = decoded(run("circle-crop", [file(original)]))
    assert (
        circle.size == (60, 60)
        and circle.getpixel((0, 0))[3] == 0
        and circle.getpixel((30, 30)) == original.getpixel((40, 30))
    )
    framed = decoded(run("image-border", [file(original)], border=2, padding=5, radius=0))
    assert framed.size == (94, 74)


def test_watermarked_batch_gif_sequence_and_ascii_exports():
    src = Image.new("RGBA", (100, 60), "blue")
    fs = [file(src, "name.png"), file(Image.new("RGBA", (100, 60), "green"), "name.png")]
    result = run("image-watermark", fs, size=12, text="mark")
    with zipfile.ZipFile(io.BytesIO(result.data)) as z:
        assert len(z.namelist()) == len(set(z.namelist())) == 2
        with Image.open(io.BytesIO(z.read(z.namelist()[0]))) as im:
            assert ImageChops.difference(im.convert("RGB"), src.convert("RGB")).getbbox()
    gif = run("gif-maker", fs, delay=120, loops=3)
    with Image.open(io.BytesIO(gif.data)) as im:
        assert im.n_frames == 2 and im.info["loop"] == 3 and im.info["duration"] == 120
        assert im.convert("RGB").getpixel((20, 20)) == (0, 0, 255)
        im.seek(1)
        assert im.convert("RGB").getpixel((20, 20)) == (0, 128, 0)
    ascii_output = run("image-to-ascii", fs[:1], columns=24, mode="Colored HTML")
    assert ascii_output.media == "text/html" and b'<span style="color:#0000ff">' in ascii_output.data


def test_screenshot_annotation_and_distinct_device_frames():
    src = Image.new("RGBA", (100, 80), "white")
    one = [file(src)]
    marks = json.dumps(
        [{"kind": "Rectangle", "x": 5, "y": 10, "x2": 80, "y2": 70, "color": "#ff0000", "width": 3}]
    )
    annotated = decoded(run("screenshot-studio", one, frame="Plain", annotations=marks, padding=0, shadow=0))
    assert annotated.size == src.size and annotated.getpixel((5, 8))[:3] == (255, 0, 0)
    variants = [
        run(slug, one, padding=0, shadow=0).data
        for slug in (
            "browser-mockup",
            "macos-window-frame",
            "windows-window-frame",
            "phone-mockup",
            "laptop-mockup",
        )
    ]
    assert len(set(variants)) == 5
