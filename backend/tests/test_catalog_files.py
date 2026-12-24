import io
import zipfile

import pytest

from pdfer.catalog.packs import files
from pdfer.developer.model import FileInput

BY = {t.slug: t for t in files.TOOLS}


def run(slug, uploads, **values):
    t = BY[slug]
    return t.run(t.inputs(values, [FileInput(name, data) for name, data in uploads]))


def test_folder_zip_rename_overview_and_collisions():
    uploads = [("photos/a.TXT", b"one"), ("photos/A.txt", b"two"), ("photos", b"foo"), ("a.jpg", b"one")]
    result = run("zip-create", uploads)
    with zipfile.ZipFile(io.BytesIO(result.data)) as z:
        assert z.namelist() == ["photos/a.TXT", "photos/A (2).txt", "photos (2)", "a.jpg"]
        assert z.read("photos/a.TXT") == b"one"
    rows = run("batch-rename", uploads, pattern="same{ext}", folders="Flatten")["rows"]
    assert rows[1][1] == "same (2).txt"
    grouped = run("file-size-analyzer", uploads, group="Containing folder")["rows"]
    assert sum(row[2] for row in grouped) == 12
    assert run("duplicate-files", uploads)["rows"][0][1] == "photos/a.TXT"
    assert run("folder-inspector", uploads)["rows"][0][0] == "text/plain"


def test_selected_zip_members_preserve_paths_and_disabled_members_are_excluded():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("nested/a.txt", "first")
        z.writestr("nested/b.txt", "second")
        z.writestr("../outside", "unsafe")
        link = zipfile.ZipInfo("link")
        link.create_system = 3
        link.external_attr = 0o120777 << 16
        z.writestr(link, "target")
    uploads = [("example.zip", buf.getvalue())]
    result = run("zip-browser", uploads)
    assert [r[2] for r in result["rows"]] == ["File", "File", "Unsafe path", "Symbolic link"]
    assert run("zip-tool", uploads, operation="Extract selection", selection="1").data == b"second"
    bundle = run("zip-tool", uploads, operation="Extract all")
    with zipfile.ZipFile(io.BytesIO(bundle.data)) as z:
        assert z.namelist() == ["nested/a.txt", "nested/b.txt"]
    with pytest.raises(ValueError):
        run("zip-tool", uploads, operation="Extract selection", selection="2")
    with pytest.raises(ValueError):
        run("zip-create", [("../outside", b"x")])
    with pytest.raises(ValueError):
        run("zip-tool", [("broken.zip", b"x")])


def test_detector_uses_contents_and_compound_signatures():
    doc = files.zip_bytes([("word/document.xml", b"<w/>")])
    rows = run(
        "file-type-detector",
        [("picture.txt", b"\x89PNG\r\n\x1a\nabc"), ("book.zip", doc), ("raw", b"\x00\x17whatever")],
    )["rows"]
    assert [r[1] for r in rows] == ["PNG image", "Word document", "Unknown binary"]


def test_portable_relative_names_and_partial_utf8_preview():
    assert files.unique_paths(["./photos//a?.png", "photos/a*.png", "CON.txt"]) == [
        "photos/a_.png",
        "photos/a_ (2).png",
        "_CON.txt",
    ]
    assert files.signature(("a" * 8191 + "éé").encode())[1] == "text/plain"
    assert files.signature("A short note".encode("utf-16"))[2] == "Unicode byte-order mark"
