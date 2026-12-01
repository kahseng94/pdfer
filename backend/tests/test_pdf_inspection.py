from io import BytesIO
from zipfile import ZipFile

import pikepdf
from PIL import Image
from fastapi.testclient import TestClient

from pdfer import core, inspection
from pdfer.api import app


def illustrated_pdf():
    jpeg = BytesIO()
    Image.new("RGB", (12, 8), "green").save(jpeg, "JPEG")
    with pikepdf.new() as pdf:
        image = pdf.make_stream(jpeg.getvalue(), Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Image,
                                Width=12, Height=8, ColorSpace=pikepdf.Name.DeviceRGB,
                                BitsPerComponent=8, Filter=pikepdf.Name.DCTDecode)
        font = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1,
                                                    BaseFont=pikepdf.Name.Helvetica))
        form = pdf.make_stream(b"/Pic Do", Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Form, BBox=[0, 0, 1, 1],
                               Resources=pikepdf.Dictionary(XObject=pikepdf.Dictionary(Pic=image)))
        for n in range(2):
            page = pdf.add_blank_page(page_size=(200, 100))
            page.Resources = pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=font), XObject=pikepdf.Dictionary(Logo=form))
            page.Contents = pdf.make_stream(b"q 12 0 0 8 4 4 cm /Logo Do Q BT /F1 12 Tf 30 40 Td (Page text) Tj ET")
            if n == 0:
                page.contents_add(b"q BI /W 1 /H 1 /CS /G /BPC 8 ID " + bytes([100]) + b" EI Q")
                page.Annots = [pdf.make_indirect(pikepdf.Dictionary(Subtype=pikepdf.Name.Text, Rect=[0, 0, 4, 4]))]
        pdf.Root.MarkInfo = pikepdf.Dictionary(Marked=True)
        pdf.Root.Version = pikepdf.Name("/1.7")
        buf = BytesIO()
        pdf.save(buf, min_version="1.4", linearize=True)
    return buf.getvalue(), jpeg.getvalue()


def test_report_covers_shared_resources_file_accounting_and_version():
    source, jpeg = illustrated_pdf()
    response = TestClient(app).post("/api/inspect", files={"file": ("slides.pdf", source)})
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    report = response.json()
    assert report["headerVersion"] == source.split(b"%PDF-")[1][:3].decode()
    assert report["catalogVersion"] == "1.7"
    assert report["tagged"] and report["linearized"] and not report["encrypted"]
    assert report["fonts"] == [{"name": "Helvetica", "type": "Type1", "embedded": False, "page": 1}]
    assert report["colors"] == {"DeviceRGB": 1, "DeviceGray": 1}
    assert report["annotations"] == {"Text": 1}
    assert sum(report["sizes"].values()) == len(source) == report["fileSize"]
    assert report["sizes"]["Embedded images"] == len(jpeg)
    assert len(report["pages"]) == 2 and all(page["bytes"] for page in report["pages"])
    assert all(page["withResources"] >= page["bytes"] + len(jpeg) for page in report["pages"])


def test_extracts_original_jpeg_and_small_inline_image_once_each():
    source, jpeg = illustrated_pdf()
    client = TestClient(app)
    upload = {"file": ("a.pdf", source)}
    images = client.post("/api/inspect", files=upload).json()["images"]
    assert len(images) == 2
    picture = next(i for i in images if i["width"] == 12)
    result = client.post("/api/embedded-images", files=upload, data={"image": picture["id"]})
    assert result.headers["content-type"] == "image/jpeg" and result.content == jpeg
    bundle = client.post("/api/embedded-images", files=upload)
    with ZipFile(BytesIO(bundle.content)) as archive:
        assert len(archive.namelist()) == 2 and len(set(archive.namelist())) == 2
        png = next(name for name in archive.namelist() if name.endswith(".png"))
        with Image.open(BytesIO(archive.read(png))) as tiny:
            assert tiny.size == (1, 1) and tiny.getpixel((0, 0)) == 100
    assert client.post("/api/embedded-images", files=upload, data={"image": "absent"}).status_code == 400


def test_reports_encryption_and_returns_no_images_for_a_blank_page():
    with pikepdf.new() as pdf:
        pdf.add_blank_page()
        data = BytesIO()
        pdf.save(data)
    locked = core.protect(data.getvalue(), "test-reader")
    upload = {"file": ("locked.pdf", locked)}
    client = TestClient(app)
    assert client.post("/api/inspect", files=upload).status_code == 400
    report = inspection.inspect(locked, "locked.pdf", "test-reader")
    assert report["encrypted"] and report["encryptionBits"] == 256 and not report["images"]
    assert client.post("/api/embedded-images", files=upload, data={"password": "test-reader"}).status_code == 400


def test_alpha_and_embedded_font_reporting():
    from conftest import make_image_pdf
    from test_stamps import settings

    source = core.stamp(make_image_pdf(side=12, nested=True, smask=True), settings("1"))
    report = inspection.inspect(source, "image.pdf")
    assert any(font["embedded"] for font in report["fonts"])
    assert report["sizes"]["Font programs"] > 0
    filename, content = inspection.extract_images(source, "image.pdf", selected=report["images"][0]["id"])
    assert filename.endswith(".png")
    with Image.open(BytesIO(content)) as image:
        assert image.mode == "RGBA" and image.size == (12, 12)
