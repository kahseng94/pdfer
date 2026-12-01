"""Regression cases for PDF coordinate mapping, page preservation and literal exports."""
import json
from io import BytesIO

import pdfplumber
import pikepdf
from fastapi.testclient import TestClient
from PIL import Image
from reportlab.pdfgen.canvas import Canvas

from pdfer.api import app


def document():
    data = BytesIO()
    canvas = Canvas(data, pagesize=(612, 792))
    for text in ("Visible control", "Remove this secret", "Part three"):
        canvas.drawString(40, 700, text)
        canvas.showPage()
    canvas.save()
    with pikepdf.open(BytesIO(data.getvalue())) as pdf:
        pdf.attachments["outline.txt"] = b"embedded notes"
        pdf.pages[1].Rotate = 90
        pdf.pages[1].CropBox = [20, 45, 580, 740]
        pdf.pages[1].UserUnit = 2
        out = BytesIO()
        pdf.save(out)
        return out.getvalue()


def text_pages(data):
    with pdfplumber.open(BytesIO(data)) as pdf:
        return [page.extract_text() for page in pdf.pages]


def test_catalog_fields_date_substitution_literal_text_and_multiple_pages():
    client = TestClient(app)
    source = ("brief.pdf", document(), "application/pdf")
    values = {"header": "{filename} | {date}", "footer": "Sheet {page}/{pages}", "date": "2024-02-29", "format": "DD/MM/YYYY", "pages": "1,3"}
    response = client.post("/api/catalog/pdf-header-footer", files={"files": source}, data={"values": json.dumps(values)})
    assert response.status_code == 200, response.text
    pages = text_pages(response.content)
    assert "brief.pdf | 29/02/2024" in pages[0] and "Sheet 1/3" in pages[0] and "Sheet 3/3" in pages[2]
    assert "29/02/2024" not in pages[1]
    date = client.post("/api/catalog/pdf-add-date", files={"files": source}, data={"values": json.dumps({"date": "2024-02-29", "format": "Month D, YYYY"})})
    assert date.status_code == 200 and "February 29, 2024" in text_pages(date.content)[0]

    literal = "<h2>*literal & unparsed*</h2>"
    body = literal + "\n" + "\n".join("Line " + str(n) for n in range(160))
    result = client.post("/api/catalog/text-to-pdf", files={"files": ("note.txt", body.encode("utf-16"), "text/plain")},
                         data={"values": json.dumps({"input": "ignored", "paper": "A4", "size": "11"})})
    assert result.status_code == 200
    pages = text_pages(result.content)
    assert len(pages) > 2 and literal in pages[0] and "Line 159" in pages[-1]


def test_markup_boxes_on_rotated_page_and_inspect_all_paper_boxes_and_attachments():
    client = TestClient(app)
    pdf = document()
    marks = [{"kind": "Underline", "page": 2, "x": 40, "y": 60, "width": 120, "height": 22},
             {"kind": "Comment", "message": "Check this item", "page": 1, "x": 50, "y": 60, "width": 18, "height": 16}]
    response = client.post("/api/pdf/markup", files={"file": ("test.pdf", pdf)}, data={"marks": json.dumps(marks)})
    assert response.status_code == 200
    with pikepdf.open(BytesIO(response.content)) as marked:
        note = marked.pages[1].Annots[0]
        assert note.Subtype == pikepdf.Name.Underline and len(note.QuadPoints) == 8
        assert [float(v) for v in note.Rect] == [50, 65, 61, 125]
        assert note.AP.N.read_bytes()
        assert str(marked.pages[0].Annots[0].Contents) == "Check this item"
    inspection = client.post("/api/inspect", files={"file": ("test.pdf", response.content)}).json()
    assert inspection["attachments"][0]["name"] == "outline.txt"
    assert inspection["dimensions"][0]["paper"] == "Letter"
    assert inspection["dimensions"][1]["rotation"] == 90
    assert inspection["dimensions"][1]["width"] == 1390
    assert inspection["dimensions"][1]["boxes"]["CropBox"] == [20, 45, 580, 740]
    assert set(inspection["dimensions"][1]["boxes"]) == {"MediaBox", "CropBox", "BleedBox", "TrimBox", "ArtBox"}


def test_selective_redaction_preserves_only_unmarked_text_and_omits_document_objects():
    client = TestClient(app)
    pixels = BytesIO()
    Image.new("RGB", (139, 112), "black").save(pixels, format="PNG")
    files = [("source", ("original.pdf", document(), "application/pdf")), ("pages", ("safe.png", pixels.getvalue(), "image/png"))]
    settings = {"sizes": json.dumps([{"width": 1390, "height": 1120}]), "marked": "[2]"}
    response = client.post("/api/redact", data=settings, files=files)
    assert response.status_code == 200
    assert text_pages(response.content) == ["Visible control", "", "Part three"]
    with pikepdf.open(BytesIO(response.content)) as pdf:
        assert not pdf.attachments and len(pdf.pages) == 3
        assert pdf.pages[1].Resources.XObject.PageImage.Width == 139
        assert b"secret" not in b"".join(stream.read_bytes() for stream in pdf.objects if isinstance(stream, pikepdf.Stream))
    assert client.post("/api/redact", data={**settings, "marked": "[3,3]"}, files=files).status_code == 400


def test_per_page_crop_and_permissions_opening_password():
    client = TestClient(app)
    file = ("original.pdf", document(), "application/pdf")
    crop = {"left": 3, "bottom": 0, "top": 5, "right": 6}
    layout = {"pages": [1, 3], "crop": dict.fromkeys(crop, 0), "crops": {"1": crop, "3": dict.fromkeys(crop, 0)}, "resize": None}
    response = client.post("/api/organize", files={"file": file}, data={"pages": "1,2,3", "layout": json.dumps(layout)})
    assert response.status_code == 200, response.text
    with pikepdf.open(BytesIO(response.content)) as pdf:
        assert round(float(pdf.pages[0].cropbox[0]), 2) == 8.50
        assert list(pdf.pages[2].cropbox) == list(pdf.pages[2].mediabox)
    response = client.post("/api/permissions", files={"file": file}, data={"owner_password": "owner", "opening_password": "reader",
                                                                          "printing": "true", "copying": "false", "editing": "false"})
    assert response.status_code == 200
    with pikepdf.open(BytesIO(response.content), password="reader") as pdf:
        assert pdf.user_password_matched and not pdf.allow.extract and pdf.allow.print_highres
