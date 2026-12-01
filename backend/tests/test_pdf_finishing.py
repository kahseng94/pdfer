import json
from io import BytesIO

import pikepdf
import pytest
from fastapi.testclient import TestClient

from conftest import make_pdf, widths
from pdfer import core
from pdfer.api import app


@pytest.mark.parametrize(("reverse", "expected"), [(False, [101, 201, 102, 202, 103]), (True, [101, 202, 102, 201, 103])])
def test_interleaves_unequal_scans_with_independent_passwords(reverse, expected):
    files = [("files", ("fronts.pdf", make_pdf([101, 102, 103], password="fronts"))),
             ("files", ("backs.pdf", make_pdf([201, 202], password="backs")))]
    client = TestClient(app)
    response = client.post("/api/merge", files=files, data={"interleave": "true", "reverse_backs": str(reverse),
                                                           "passwords": json.dumps(["fronts", "backs"])})
    assert response.status_code == 200
    assert widths(core.unlock(response.content, password="fronts")) == expected
    assert client.post("/api/merge", files=files + [files[0]], data={"interleave": "true"}).status_code == 400


@pytest.mark.parametrize(("printing", "copying", "editing"), [(True, False, False), (False, True, True), (False, False, False)])
def test_reader_permissions_open_without_password_and_owner_can_edit(printing, copying, editing):
    client = TestClient(app)
    result = client.post("/api/permissions", files={"file": ("source.pdf", make_pdf([200], password="read"))},
                         data={"password": "read", "owner_password": "manage", "printing": printing, "copying": copying, "editing": editing})
    assert result.status_code == 200
    with pikepdf.open(BytesIO(result.content)) as pdf:
        assert pdf.user_password_matched and not pdf.owner_password_matched
        assert pdf.allow.print_highres == pdf.allow.print_lowres == printing
        assert pdf.allow.extract == copying and pdf.allow.accessibility
        assert pdf.allow.modify_annotation == pdf.allow.modify_other == pdf.allow.modify_assembly == pdf.allow.modify_form == editing
    with pikepdf.open(BytesIO(result.content), password="manage") as owner:
        assert owner.owner_password_matched


@pytest.mark.parametrize("rotation", [0, 90, 180, 270])
def test_margin_expansion_uses_visible_edges_keeps_scale_and_document_data(rotation):
    with pikepdf.new() as src:
        page = src.add_blank_page(page_size=(320, 420))
        page.CropBox = [20, 30, 220, 330]
        page.UserUnit = 2
        page.Rotate = rotation
        page.Contents = src.make_stream(b"1 0 0 rg 0 0 320 420 re f")
        page.Annots = [src.make_indirect(pikepdf.Dictionary(Subtype=pikepdf.Name.Link, Rect=[0, 0, 10, 10]))]
        src.add_blank_page(page_size=(100, 150))
        src.docinfo.Title = "Test title"
        buf = BytesIO()
        src.save(buf, encryption=pikepdf.Encryption(owner="manage", user=""))
    edges = dict(top=8, right=12, bottom=4, left=20)
    layout = core.parse_page_layout(json.dumps({"pages": [1], "padding": edges}), 2)
    result = core.organize(buf.getvalue(), [(1, 0), (2, 0)], layout=layout)
    with pikepdf.open(BytesIO(buf.getvalue())) as original, pikepdf.open(BytesIO(result), password="manage") as pdf:
        frame, w, h = core._display_frame(original.pages[0])
        scale = 72 / 25.4 / 2
        expected = pikepdf.Matrix(*frame).transform(pikepdf.Rectangle(-20*scale, -4*scale, w+12*scale, h+8*scale))
        assert list(map(float, pdf.pages[0].cropbox)) == pytest.approx(list(map(float, expected.as_array())), abs=1e-5)
        assert pdf.pages[0].rotation == rotation and pdf.pages[0].UserUnit == 2
        assert pdf.pages[0].Annots[0].F & 2 and pdf.docinfo.Title == "Test title" and pdf.owner_password_matched
        ops = [str(op) for _, op in pikepdf.parse_content_stream(pdf.pages[0])]
        assert ops == ["q", "re", "W", "n", "rg", "re", "f", "Q"]
        assert pdf.pages[1].mediabox == original.pages[1].mediabox


def test_expanding_a_cropped_page_clips_annotation_appearances_at_the_original_edge():
    with pikepdf.new() as pdf:
        page = pdf.add_blank_page(page_size=(200, 200))
        page.CropBox = [20, 20, 180, 180]
        appearance = pdf.make_stream(b"1 0 0 rg 0 0 40 20 re f", Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Form,
                                     BBox=[0, 0, 40, 20])
        page.Annots = [pdf.make_indirect(pikepdf.Dictionary(Subtype=pikepdf.Name.Stamp, Rect=[0, 50, 40, 70],
                                                              AP=pikepdf.Dictionary(N=appearance)))]
        original = BytesIO()
        pdf.save(original)
    settings = core.parse_page_layout(json.dumps({"pages": [1], "padding": dict.fromkeys(("top", "left", "bottom", "right"), 5)}), 1)
    result = core.organize(original.getvalue(), [(1, 0)], layout=settings)
    with pikepdf.open(BytesIO(result)) as pdf:
        annot = pdf.pages[0].Annots[0]
        assert list(annot.Rect) == list(annot.AP.N.BBox) == [20, 50, 40, 70]
        assert list(annot.AP.N.Resources.XObject.Original.BBox) == [0, 0, 40, 20]
