from io import BytesIO

import pikepdf
import pytest
from conftest import make_pdf
from fastapi.testclient import TestClient

from pdfer import core, tables
from pdfer.api import app
from pdfer.spreadsheets import Cancelled

ROWS = [["Item", "Qty", "Price"], ["Apples", "3", "1.20"], ["Pears", "10", "0.75"]]


def _escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def table_page(pdf: pikepdf.Pdf, rows, *, ruled=True, left=72, top=700, width=120, height=24, rotate=0, extra=b""):
    page = pdf.add_blank_page(page_size=(612, 792))
    page.Resources = pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=pikepdf.Dictionary(Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1, BaseFont=pikepdf.Name.Helvetica)))
    ops = []
    columns = max(len(row) for row in rows)
    if ruled:
        bottom = top - height * len(rows)
        right = left + width * columns
        for r in range(len(rows) + 1):
            ops.append(f"{left} {top - r * height} m {right} {top - r * height} l S")
        for c in range(columns + 1):
            ops.append(f"{left + c * width} {top} m {left + c * width} {bottom} l S")
    for r, row in enumerate(rows):
        for c, text in enumerate(row):
            ops.append(f"BT /F1 10 Tf {left + c * width + 4} {top - (r + 1) * height + 8} Td ({_escape(text)}) Tj ET")
    content = "\n".join(ops).encode() + extra
    if rotate == 90:
        # Draw in the displayed (landscape) frame so the table reads upright once the page turns.
        content = b"q 0 1 -1 0 612 0 cm\n" + content + b"\nQ"
    page.Contents = pdf.make_stream(content)
    if rotate:
        page.Rotate = rotate
    return page


def table_pdf(*pages, password=None, rotate=0, ruled=True) -> bytes:
    with pikepdf.new() as pdf:
        for rows in pages:
            if rows is None:
                pdf.add_blank_page(page_size=(612, 792))
            else:
                table_page(pdf, rows, rotate=rotate, ruled=ruled, top=500 if rotate else 700)
        out = BytesIO()
        pdf.save(out, encryption=pikepdf.Encryption(user=password, owner=password + "-owner", R=6) if password else False)
        return out.getvalue()


def test_finds_a_ruled_table_with_its_cells_page_and_box():
    result = tables.find(table_pdf(ROWS))
    assert result["pages"] == 1
    assert result["searched"] == [1]
    assert result["noText"] == []
    [table] = result["tables"]
    assert table["page"] == 1 and table["index"] == 1
    assert table["rows"] == ROWS
    assert table["pageSize"] == [612, 792]
    left, top, right, bottom = table["bbox"]
    assert left == pytest.approx(72, abs=1) and right == pytest.approx(432, abs=1)
    assert top == pytest.approx(92, abs=1) and bottom == pytest.approx(164, abs=1)


def test_text_alignment_finds_tables_without_lines_and_lines_mode_does_not():
    rows = [["Name", "City", "Score"], ["Ann", "Oslo", "12"], ["Bob", "Rome", "7"], ["Cy", "Lima", "30"]]
    data = table_pdf(rows, ruled=False)
    assert tables.find(data, mode="lines")["tables"] == []
    [table] = tables.find(data, mode="text")["tables"]
    assert table["rows"] == rows


def test_chosen_pages_keep_their_numbers_and_scans_are_reported():
    second = [["A", "B"], ["1", "2"]]
    data = table_pdf(ROWS, None, second, None)
    result = tables.find(data, pages="2-4")
    assert result["searched"] == [2, 3, 4]
    assert [(t["page"], t["index"], t["rows"]) for t in result["tables"]] == [(3, 1, second)]
    assert result["noText"] == [2, 4]
    # Repeated pages are searched once, in the order first given.
    assert tables.find(data, pages="3, 1, 3")["searched"] == [3, 1]
    with pytest.raises(core.PdfToolError, match="outside pages"):
        tables.find(data, pages="9")


def test_numbers_several_tables_on_one_page():
    with pikepdf.new() as pdf:
        page = table_page(pdf, ROWS)
        second = pdf.make_stream(b"\n".join([
            b"72 400 m 312 400 l S", b"72 376 m 312 376 l S", b"72 352 m 312 352 l S",
            b"72 400 m 72 352 l S", b"192 400 m 192 352 l S", b"312 400 m 312 352 l S",
            b"BT /F1 10 Tf 76 384 Td (Left) Tj ET", b"BT /F1 10 Tf 196 384 Td (Right) Tj ET",
            b"BT /F1 10 Tf 76 360 Td (x) Tj ET", b"BT /F1 10 Tf 196 360 Td (y) Tj ET",
        ]))
        page.Contents = pikepdf.Array([page.Contents, second])
        out = BytesIO()
        pdf.save(out)
    found = tables.find(out.getvalue())["tables"]
    assert [(t["index"], t["rows"]) for t in found] == [(1, ROWS), (2, [["Left", "Right"], ["x", "y"]])]


def test_drops_empty_rows_and_columns_and_single_columns():
    assert tables._clean([["", "a", None], [None, "", ""], ["", " b \n c ", ""]]) == [["a"], ["b\nc"]]
    assert tables._clean([[None, None]]) == []
    assert tables._cell("x\x00y\x07z\tw") == "xyz\tw"
    single = table_pdf([["only"], ["column"]])
    assert tables.find(single)["tables"] == []


def test_reads_password_protected_and_rotated_pages():
    data = table_pdf(ROWS, password="secret")
    with pytest.raises(core.PdfToolError, match="password-protected"):
        tables.find(data, "locked.pdf")
    with pytest.raises(core.PdfToolError, match="incorrect"):
        tables.find(data, "locked.pdf", "wrong")
    assert tables.find(data, "locked.pdf", "secret")["tables"][0]["rows"] == ROWS
    rotated = tables.find(table_pdf(ROWS, rotate=90))["tables"][0]
    assert rotated["rows"] == ROWS
    assert rotated["pageSize"] == [792, 612]
    assert rotated["bbox"][0] == pytest.approx(72, abs=1) and rotated["bbox"][1] == pytest.approx(112, abs=1)


def test_limits_pages_cells_and_modes(monkeypatch):
    data = make_pdf([100] * 3)
    monkeypatch.setattr(tables, "MAX_PAGES", 2)
    with pytest.raises(core.PdfToolError, match="at most 2 pages"):
        tables.find(data)
    assert tables.find(data, pages="1-2")["noText"] == [1, 2]
    monkeypatch.setattr(tables, "MAX_CELLS", 8)
    with pytest.raises(core.PdfToolError, match="too many table cells"):
        tables.find(table_pdf(ROWS))
    with pytest.raises(core.PdfToolError, match="ruled lines or text"):
        tables.find(data, mode="stream")
    with pytest.raises(core.PdfToolError, match="isn't a valid PDF"):
        tables.find(b"not a pdf", "bad.pdf")


def test_stops_when_cancelled():
    with pytest.raises(Cancelled):
        tables.find(table_pdf(ROWS), cancelled=lambda: True)


def test_api_returns_tables_as_json():
    client = TestClient(app)
    data = table_pdf(None, ROWS, password="pw")
    response = client.post("/api/tables", files={"file": ("report.pdf", data, "application/pdf")}, data={"password": "pw", "pages": "2"})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert body["tables"][0]["rows"] == ROWS and body["tables"][0]["page"] == 2
    bad = client.post("/api/tables", files={"file": ("report.pdf", data, "application/pdf")}, data={"password": "nope"})
    assert bad.status_code == 400 and "incorrect" in bad.json()["detail"]
    invalid = client.post("/api/tables", files={"file": ("report.pdf", data, "application/pdf")}, data={"mode": "magic", "password": "pw"})
    assert invalid.status_code == 422
