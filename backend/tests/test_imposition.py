import json
from io import BytesIO

import pikepdf
import pypdfium2 as pdfium
import pytest
from fastapi.testclient import TestClient

from pdfer import core, imposition
from pdfer.api import app

# One distinct colour per source page, filling it, with a black marker in its top-left corner.
COLORS = [(1, 0, 0), (0, 0.6, 0), (0, 0, 1), (1, 0.8, 0), (0.6, 0, 0.6), (0, 0.7, 0.7), (1, 0.5, 0), (0.4, 0.2, 0), (0.5, 0.5, 0.5)]
RGB = [tuple(round(c * 255) for c in color) for color in COLORS]
A4 = (595.276, 841.89)


def colour_pdf(count: int, size=(612, 792), rotate=0, password=None, crop=None, annotation=False) -> bytes:
    with pikepdf.new() as pdf:
        for i in range(count):
            page = pdf.add_blank_page(page_size=size)
            r, g, b = COLORS[i % len(COLORS)]
            w, h = size
            # Draw in the displayed frame so the marker is top-left after /Rotate 90.
            frame = b"0 1 -1 0 %d 0 cm " % w if rotate == 90 else b""
            dw, dh = (h, w) if rotate == 90 else (w, h)
            page.Contents = pdf.make_stream(b"q " + frame + f"{r} {g} {b} rg 0 0 {dw} {dh} re f 0 g 0 {dh - 40} 40 40 re f".encode() + b" Q")
            if rotate:
                page.Rotate = rotate
            if crop:
                page.CropBox = crop
            if annotation:
                appearance = pdf.make_stream(b"1 1 1 rg 0 0 100 100 re f", Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Form, BBox=[0, 0, 100, 100])
                page.Annots = pdf.make_indirect(pikepdf.Array([pdf.make_indirect(pikepdf.Dictionary(
                    Type=pikepdf.Name.Annot, Subtype=pikepdf.Name.Square, Rect=[200, 200, 300, 300], F=4,
                    AP=pikepdf.Dictionary(N=appearance)))]))
        out = BytesIO()
        pdf.save(out, encryption=pikepdf.Encryption(user=password, owner=password + "!", R=6) if password else False)
        return out.getvalue()


def impose(data, **settings):
    return imposition.impose(data, json.dumps(settings))


def sheets(data):
    with pikepdf.open(BytesIO(data)) as pdf:
        return [(round(float(p.mediabox[2]), 1), round(float(p.mediabox[3]), 1)) for p in pdf.pages]


def colour_at(data, page, x, y, scale=0.25):
    """The RGB colour at (x, y) points from the sheet's top-left corner."""
    document = pdfium.PdfDocument(data)
    image = document[page].render(scale=scale).to_pil().convert("RGB")
    return image.getpixel((int(x * scale), int(y * scale)))


def close(actual, expected, tolerance=12):
    return all(abs(a - e) <= tolerance for a, e in zip(actual, expected))


def test_two_up_puts_pages_side_by_side_on_a_landscape_sheet_of_the_same_size():
    out = impose(colour_pdf(3), perSheet=2, margin=0, gap=0)
    assert sheets(out) == [(792, 612), (792, 612)]
    assert close(colour_at(out, 0, 396 / 2, 306), RGB[0])
    assert close(colour_at(out, 0, 396 * 1.5, 306), RGB[1])
    assert close(colour_at(out, 1, 396 / 2, 306), RGB[2])
    assert close(colour_at(out, 1, 396 * 1.5, 306), (255, 255, 255))


@pytest.mark.parametrize(("order", "expected"), [("across", [0, 1, 2, 3]), ("down", [0, 2, 1, 3])])
def test_four_up_fills_rows_or_columns_in_reading_order(order, expected):
    out = impose(colour_pdf(4), perSheet=4, paper="a4", order=order, margin=0, gap=0)
    width, height = A4
    assert sheets(out) == [(round(width, 1), round(height, 1))]
    positions = [(width / 4, height / 4), (width * 3 / 4, height / 4), (width / 4, height * 3 / 4), (width * 3 / 4, height * 3 / 4)]
    assert [next(i for i, rgb in enumerate(RGB) if close(colour_at(out, 0, x, y), rgb)) for x, y in positions] == expected


def test_right_to_left_starts_at_the_right():
    out = impose(colour_pdf(2), perSheet=2, rtl=True, margin=0, gap=0)
    assert close(colour_at(out, 0, 396 * 1.5, 306), RGB[0])
    assert close(colour_at(out, 0, 396 / 2, 306), RGB[1])


def test_rotated_and_cropped_pages_are_placed_upright_and_clipped():
    out = impose(colour_pdf(2, rotate=90), perSheet=2, margin=0, gap=0)
    # Landscape pages (792 x 612 as shown) stack on a portrait sheet of that size.
    assert sheets(out) == [(612, 792)]
    # The marker drawn at each page's displayed top-left corner is still there, next to the side padding.
    left = (612 - 792 * 396 / 612) / 2
    assert colour_at(out, 0, left + 8, 8, scale=1) == (0, 0, 0)
    assert close(colour_at(out, 0, left - 8, 8, scale=1), (255, 255, 255))
    assert close(colour_at(out, 0, left + 40, 8, scale=1), RGB[0])
    assert close(colour_at(out, 0, 306, 600), RGB[1])
    cropped = impose(colour_pdf(2, crop=[0, 392, 612, 792]), perSheet=2, paper="a4", orientation="portrait", margin=0, gap=0)
    # The 612 x 400 visible area is scaled into each half; nothing outside the crop shows in the white around it.
    assert close(colour_at(cropped, 0, A4[0] / 2, A4[1] / 4), RGB[0])
    assert close(colour_at(cropped, 0, A4[0] / 2, 4), (255, 255, 255))


def test_auto_orientation_picks_the_layout_that_shows_pages_largest():
    assert imposition.choose_layout((612, 792), (612, 792), 2, "auto", 0, 0) == ((792, 612), (1, 2))
    assert imposition.choose_layout((612, 792), (612, 792), 4, "auto", 0, 0) == ((612, 792), (2, 2))
    assert imposition.choose_layout((792, 612), (612, 792), 2, "auto", 0, 0) == ((612, 792), (2, 1))
    assert imposition.choose_layout((612, 792), (612, 792), 6, "auto", 0, 0) == ((792, 612), (2, 3))
    assert imposition.choose_layout((792, 612), (612, 792), 2, "portrait", 0, 0) == ((612, 792), (2, 1))
    assert imposition.choose_layout((612, 792), (612, 792), 2, "landscape", 0, 0) == ((792, 612), (1, 2))


def test_repeat_fills_each_sheet_with_one_page():
    out = impose(colour_pdf(2), perSheet=4, repeat=True, margin=0, gap=0)
    assert len(sheets(out)) == 2
    assert close(colour_at(out, 1, 612 * 3 / 4, 792 * 3 / 4), RGB[1])


def test_margins_gaps_and_borders():
    out = impose(colour_pdf(2), perSheet=2, margin=20, gap=10, borders=True)
    mm = 72 / 25.4
    assert close(colour_at(out, 0, 5 * mm, 306, scale=1), (255, 255, 255))
    with pikepdf.open(BytesIO(out)) as pdf:
        assert b" re S" in pdf.pages[0].Contents.read_bytes()
    with pytest.raises(core.PdfToolError, match="too little room"):
        impose(colour_pdf(2), perSheet=16, paper="a5", margin=50, gap=50)


def test_booklet_order_for_saddle_stitching():
    assert imposition.booklet_order(8) == [(7, 0), (1, 6), (5, 2), (3, 4)]
    assert imposition.booklet_order(8, rtl=True) == [(0, 7), (6, 1), (2, 5), (4, 3)]
    assert imposition.booklet_order(4) == [(3, 0), (1, 2)]


def test_booklet_pads_to_four_and_turns_backs_for_long_edge_printers():
    out = impose(colour_pdf(5), mode="booklet", paper="a4", margin=0, gap=0)
    width, height = A4[1], A4[0]
    assert len(sheets(out)) == 4 and sheets(out)[0] == (round(width, 1), round(height, 1))
    # Front of sheet 1: blank padding (page 8) on the left, page 1 on the right.
    assert close(colour_at(out, 0, width / 4, height / 2), (255, 255, 255))
    assert close(colour_at(out, 0, width * 3 / 4, height / 2), RGB[0])
    # Back of sheet 1: page 2 on the left, blank page 7 on the right.
    assert close(colour_at(out, 1, width / 4, height / 2), RGB[1])
    turned = impose(colour_pdf(5), mode="booklet", paper="a4", margin=0, gap=0, longEdge=True)
    assert close(colour_at(turned, 1, width * 3 / 4, height / 2), RGB[1])
    assert close(colour_at(turned, 0, width * 3 / 4, height / 2), RGB[0])


def test_chosen_pages_annotations_and_passwords():
    data = colour_pdf(4, password="pw", annotation=True)
    out = imposition.impose(data, json.dumps({"perSheet": 2, "pages": "3, 1", "margin": 0, "gap": 0}), "x.pdf", "pw")
    with pytest.raises(pikepdf.PasswordError):
        pikepdf.open(BytesIO(out))
    with pikepdf.open(BytesIO(out), password="pw") as pdf:
        assert len(pdf.pages) == 1
        assert "/Annots" not in pdf.pages[0].obj
        plain = BytesIO()
        pdf.save(plain)
    rendered = plain.getvalue()
    assert close(colour_at(rendered, 0, 396 / 2, 50), RGB[2])
    assert close(colour_at(rendered, 0, 396 * 1.5, 50), RGB[0])
    with pytest.raises(core.PdfToolError, match="outside pages"):
        imposition.impose(data, json.dumps({"pages": "9"}), "x.pdf", "pw")


def test_flattened_annotations_are_drawn_on_the_sheet():
    out = impose(colour_pdf(1, annotation=True), perSheet=2, margin=0, gap=0)
    scale = 396 / 612
    # The annotation covered 200-300 pt of a 792 pt tall page, measured from the bottom.
    x, y = 250 * scale, (306 - 792 * scale / 2) + (792 - 250) * scale
    assert close(colour_at(out, 0, x, y, scale=1), (255, 255, 255))
    assert close(colour_at(out, 0, 100 * scale, y, scale=1), RGB[0])


@pytest.mark.parametrize("settings", [
    "nope", "[]", {"perSheet": 3}, {"perSheet": "2"}, {"mode": "poster"}, {"paper": "b5"}, {"margin": -1},
    {"gap": 51}, {"margin": float("nan")}, {"rtl": "yes"}, {"pages": 4}, {"orientation": "sideways"},
])
def test_rejects_invalid_settings(settings):
    with pytest.raises(core.PdfToolError):
        imposition.parse(settings if isinstance(settings, str) else json.dumps(settings))


def test_api_names_the_output():
    client = TestClient(app)
    upload = {"file": ("Notes.pdf", colour_pdf(4), "application/pdf")}
    response = client.post("/api/impose", files=upload, data={"settings": json.dumps({"perSheet": 4})})
    assert response.status_code == 200
    assert "Notes_4up.pdf" in response.headers["content-disposition"]
    booklet = client.post("/api/impose", files=upload, data={"settings": json.dumps({"mode": "booklet"})})
    assert "Notes_booklet.pdf" in booklet.headers["content-disposition"]
    bad = client.post("/api/impose", files=upload, data={"settings": json.dumps({"perSheet": 5})})
    assert bad.status_code == 400


def test_form_field_values_without_appearances_are_drawn():
    with pikepdf.new() as pdf:
        page = pdf.add_blank_page(page_size=(612, 792))
        helv = pdf.make_indirect(pikepdf.Dictionary(Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1, BaseFont=pikepdf.Name.Helvetica))
        field = pdf.make_indirect(pikepdf.Dictionary(
            Type=pikepdf.Name.Annot, Subtype=pikepdf.Name.Widget, FT=pikepdf.Name.Tx, T=pikepdf.String("name"),
            V=pikepdf.String("WWWWWWWW"), DA=pikepdf.String("/Helv 40 Tf 0 g"), Rect=[50, 600, 562, 700], F=4, P=page.obj))
        page.Annots = pdf.make_indirect(pikepdf.Array([field]))
        pdf.Root.AcroForm = pdf.make_indirect(pikepdf.Dictionary(Fields=[field], NeedAppearances=True, DR=pikepdf.Dictionary(Font=pikepdf.Dictionary(Helv=helv))))
        source = BytesIO()
        pdf.save(source)
    out = impose(source.getvalue(), perSheet=2, margin=0, gap=0)
    document = pdfium.PdfDocument(out)
    image = document[0].render(scale=1).to_pil().convert("L")
    scale = 396 / 612
    top = 306 - 792 * scale / 2
    field_box = (int(50 * scale), int(top + 92 * scale), int(562 * scale), int(top + 192 * scale))
    assert image.crop(field_box).getextrema()[0] < 80
