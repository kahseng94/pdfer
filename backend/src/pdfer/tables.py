"""Find tables in a PDF's text layer and return their cells as text.

pdfplumber reads a decrypted copy of only the chosen pages, so passwords and
damaged cross-reference tables are handled by qpdf the same way as elsewhere.
Scanned pages have no text to find; they are reported so OCR can run first.
"""
from collections.abc import Callable
from io import BytesIO

import pdfplumber
import pikepdf

from pdfer import core
from pdfer.cancellation import Cancelled

MAX_PAGES = 200
MAX_CELLS = 2_000_000
MAX_CELL_CHARS = 32_767
MODES = {
    # Ruling lines drawn around and between cells.
    "lines": {"vertical_strategy": "lines", "horizontal_strategy": "lines"},
    # Columns of aligned words, for tables drawn without lines.
    "text": {"vertical_strategy": "text", "horizontal_strategy": "text"},
}


def _never() -> bool:
    return False


def _page_numbers(spec: str, total: int) -> list[int]:
    if not spec.strip():
        return list(range(1, total + 1))
    numbers = (n for start, end in core.parse_ranges(spec, total) for n in range(start, end + 1))
    return list(dict.fromkeys(numbers))


def _cell(value: str | None) -> str:
    if not value:
        return ""
    lines = value.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    text = "\n".join(line.strip() for line in lines).strip()
    # Keep tabs and line breaks; other control characters cannot go into a workbook.
    return "".join(char for char in text if char in "\t\n" or ord(char) >= 32)[:MAX_CELL_CHARS]


def _clean(rows: list[list[str | None]]) -> list[list[str]]:
    """Text cells with the rows and columns that are empty throughout removed."""
    grid = [[_cell(value) for value in row] for row in rows]
    grid = [row for row in grid if any(row)]
    if not grid:
        return []
    width = max(len(row) for row in grid)
    grid = [row + [""] * (width - len(row)) for row in grid]
    keep = [column for column in range(width) if any(row[column] for row in grid)]
    return [[row[column] for column in keep] for row in grid]


def find(data: bytes, name: str = "document.pdf", password: str = "", pages: str = "", mode: str = "lines",
         cancelled: Callable[[], bool] = _never) -> dict:
    """Tables on the chosen pages (a spec like "1-3, 5"; empty for all), in page order.

    Each table has its 1-based `page` and `index` on that page, `bbox` as
    `[left, top, right, bottom]` in points from the page's top-left corner as
    displayed, the page's displayed `pageSize`, and `rows` of text cells.
    Only tables with at least two columns are kept. `noText` lists chosen
    pages without any text, such as scans.
    """
    if mode not in MODES:
        raise core.PdfToolError("Choose ruled lines or text alignment to find tables.")
    with core._open(data, name, password) as pdf:
        total = len(pdf.pages)
        numbers = _page_numbers(pages, total)
        if len(numbers) > MAX_PAGES:
            raise core.PdfToolError(f"Look for tables on at most {MAX_PAGES} pages at a time. Enter a page range.")
        with pikepdf.new() as chosen:
            chosen.pages.extend(pdf.pages[n - 1] for n in numbers)
            plain = core._save(chosen)

    tables, no_text, cells = [], [], 0
    try:
        with pdfplumber.open(BytesIO(plain)) as document:
            for number, page in zip(numbers, document.pages, strict=True):
                if cancelled():
                    raise Cancelled
                if not page.chars:
                    no_text.append(number)
                    continue
                index = 0
                for table in page.find_tables(MODES[mode]):
                    rows = _clean(table.extract())
                    if not rows or len(rows[0]) < 2:
                        continue
                    cells += len(rows) * len(rows[0])
                    if cells > MAX_CELLS:
                        raise core.PdfToolError("These pages hold too many table cells to show at once. Enter a smaller page range.")
                    index += 1
                    x0, top, x1, bottom = (round(float(v), 2) for v in table.bbox)
                    tables.append({"page": number, "index": index, "bbox": [x0, top, x1, bottom],
                                   "pageSize": [round(float(page.width), 2), round(float(page.height), 2)], "rows": rows})
                page.close()
    except (Cancelled, core.PdfToolError):
        raise
    except Exception:  # noqa: BLE001 - pdfplumber raises a mixed bag for text it can't read
        raise core.PdfToolError(f"The text in {name} could not be read to find tables.") from None
    return {"pages": total, "searched": numbers, "tables": tables, "noText": no_text}
