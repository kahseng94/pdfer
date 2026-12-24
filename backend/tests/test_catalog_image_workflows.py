import io
import zipfile

from PIL import Image

from pdfer.catalog.packs.images import TOOLS
from pdfer.developer.model import FileInput

BY = {t.slug: t for t in TOOLS}


def source(im, name="source.png"):
    data = io.BytesIO()
    im.save(data, "PNG")
    return FileInput(name, data.getvalue(), "image/png")


def run(slug, files, **settings):
    tool = BY[slug]
    return tool.run(tool.inputs({key: str(value) for key, value in settings.items()}, files))


def decoded(data):
    with Image.open(io.BytesIO(data)) as im:
        return im.convert("RGBA")


def test_native_size_joins_and_batch_crop():
    red = source(Image.new("RGB", (10, 7), "red"), "folder/a.png")
    blue = source(Image.new("RGB", (6, 15), "blue"), "folder/nested/b.png")
    result = decoded(run("screenshot-stitch-horizontal", [red, blue]).data)
    assert (
        result.size == (16, 15)
        and result.getpixel((9, 0)) == (255, 0, 0, 255)
        and result.getpixel((10, 0)) == (0, 0, 255, 255)
    )
    assert result.getpixel((0, 9))[3] == 0
    assert decoded(run("screenshot-stitch-vertical", [red, blue]).data).size == (10, 22)
    transformed = run("image-transform", [red, blue], turn=90, flip="Both", ratio="1:1", border=2)
    with zipfile.ZipFile(io.BytesIO(transformed.data)) as archive:
        assert decoded(archive.read("folder/a.png")).size == (11, 11)
        assert decoded(archive.read("folder/nested/b.png")).size == (10, 10)
    assert decoded(run("batch-crop", [red], ratio="1:1").data).size == (7, 7)
    assert decoded(run("image-rotate", [red], angle=12).data).width > 10


def test_color_connectivity_soft_alpha_and_ink_export():
    im = Image.new("RGB", (7, 7), "#d9eaf9")
    for x in range(1, 6):
        for y in range(1, 6):
            im.putpixel((x, y), (10, 10, 10))
    im.putpixel((3, 3), (217, 234, 249))
    edge = decoded(run("remove-background", [source(im)], key="#d9eaf9", tolerance=0, softness=0).data)
    assert edge.getpixel((0, 0))[3] == 0 and edge.getpixel((3, 3))[3] == 255
    all_pixels = decoded(
        run("remove-background", [source(im)], key="#d9eaf9", mode="Everywhere", tolerance=0, softness=0).data
    )
    assert all_pixels.getpixel((3, 3))[3] == 0
    sig = Image.new("RGB", (3, 1), "white")
    sig.putpixel((1, 0), (127, 127, 127))
    sig.putpixel((2, 0), (0, 0, 0))
    out = decoded(
        run(
            "signature-extractor",
            [source(sig)],
            tolerance=0,
            softness=255,
            recolor="Solid ink color",
            ink="#123456",
        ).data
    )
    assert out.getpixel((1, 0)) == (18, 52, 86, 128) and out.getpixel((0, 0))[3] == 0


def test_avif_stream_batch_tree_and_contact_captions():
    im = Image.new("RGBA", (32, 20), (165, 84, 72, 150))
    answer = run("image-convert", [source(im)], format="AVIF")
    with Image.open(io.BytesIO(answer.data)) as avif:
        assert (
            avif.format == "AVIF"
            and avif.size == im.size
            and avif.convert("RGBA").getpixel((10, 8))[3] == 150
        )
    batch = run(
        "batch-compress",
        [
            source(im, "gallery/pic.png"),
            source(im, "gallery/sub/pic.png"),
            FileInput("gallery/sub/info.txt", b"notes", "text/plain"),
        ],
        format="WebP",
    )
    with zipfile.ZipFile(io.BytesIO(batch.data)) as archive:
        assert archive.namelist() == ["gallery/pic.webp", "gallery/sub/pic.webp"]
    a = run("contact-sheet", [source(im), source(im)], caption="Custom per cell", captions="Oak\nPine")
    b = run("contact-sheet", [source(im), source(im)], caption="Custom per cell", captions="Oak\nElm")
    assert a.data != b.data
    assert run("image-dimensions", [source(im)])["rows"][0][2:4] == ["8:5", 0.00064]


def test_all_looks_keep_alpha_and_strength_zero_restores_source():
    im = Image.new("RGBA", (24, 25), (117, 104, 86, 100))
    f = source(im)
    for slug in ("image-filters", "image-effects"):
        picker = next(field for field in BY[slug].fields if field["key"] == "effect")
        outputs = []
        for name in picker["options"]:
            output = decoded(run(slug, [f], effect=name).data)
            assert output.getpixel((3, 3))[3] == 100
            outputs.append(output.tobytes())
        assert len(set(outputs)) >= len(outputs) // 2
        assert decoded(run(slug, [f], strength=0).data).tobytes() == im.tobytes()
