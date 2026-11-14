"""Several pages on each sheet (N-up), and saddle-stitched booklets.

Each source page becomes a form XObject clipped to what a viewer shows (the
crop box, upright after /Rotate), so text and vector graphics stay intact.
Visible annotations and form-field values are flattened into the page first,
because annotations cannot be scaled onto another page; links do not survive.
"""
import json
import math
from collections.abc import Sequence
from dataclasses import dataclass

import pikepdf

from pdfer import core

MM = 72 / 25.4
PAPERS_MM = {
    "a5": (148, 210), "a4": (210, 297), "a3": (297, 420),
    "letter": (215.9, 279.4), "legal": (215.9, 355.6), "tabloid": (279.4, 431.8),
}
PER_SHEET = (2, 4, 6, 8, 9, 16)
MAX_SPACING_MM = 50
MIN_CELL = 10 * MM
BORDER_WIDTH = 0.5
BORDER_GRAY = 0.6


@dataclass(frozen=True)
class Imposition:
    mode: str  # "nup" or "booklet"
    per_sheet: int
    paper: str  # a PAPERS_MM key, or "source" for the first chosen page's size
    orientation: str  # "auto", "portrait" or "landscape"; booklets are always landscape
    order: str  # "across" (rows first) or "down" (columns first)
    rtl: bool  # right to left: rows run leftwards, and booklets bind on the right
    margin: float  # points around the sheet
    gap: float  # points between pages
    borders: bool
    repeat: bool  # N-up only: fill each sheet with copies of one page
    long_edge: bool  # booklets only: turn the backs for printers that flip on the long edge
    pages: str


def parse(spec: str) -> Imposition:
    try:
        value = json.loads(spec)
    except (TypeError, ValueError):
        raise core.PdfToolError("Layout settings must be valid JSON.") from None
    if not isinstance(value, dict):
        raise core.PdfToolError("Layout settings must be an object.")

    def choice(key: str, options: Sequence, default):
        found = value.get(key, default)
        if found not in options or type(found) is not type(default):
            raise core.PdfToolError(f"{key} must be one of {', '.join(str(o) for o in options)}.")
        return found

    def flag(key: str) -> bool:
        found = value.get(key, False)
        if not isinstance(found, bool):
            raise core.PdfToolError(f"{key} must be true or false.")
        return found

    def spacing(key: str, default: float) -> float:
        found = value.get(key, default)
        if type(found) not in (int, float) or not math.isfinite(found) or not 0 <= found <= MAX_SPACING_MM:
            raise core.PdfToolError(f"{key.capitalize()} must be between 0 and {MAX_SPACING_MM} mm.")
        return found * MM

    pages = value.get("pages", "")
    if not isinstance(pages, str) or len(pages) > 10_000:
        raise core.PdfToolError("Pages must be ranges like 1-4, 7.")
    mode = choice("mode", ("nup", "booklet"), "nup")
    return Imposition(
        mode=mode,
        per_sheet=2 if mode == "booklet" else choice("perSheet", PER_SHEET, 2),
        paper=choice("paper", ("source", *PAPERS_MM), "source"),
        orientation=choice("orientation", ("auto", "portrait", "landscape"), "auto"),
        order=choice("order", ("across", "down"), "across"),
        rtl=flag("rtl"), margin=spacing("margin", 5), gap=spacing("gap", 5),
        borders=flag("borders"), repeat=flag("repeat"), long_edge=flag("longEdge"), pages=pages,
    )


def _page_numbers(spec: str, total: int) -> list[int]:
    if not spec.strip():
        return list(range(1, total + 1))
    return [n for start, end in core.parse_ranges(spec, total) for n in range(start, end + 1)]


def _grids(count: int) -> list[tuple[int, int]]:
    """(rows, columns) pairs that hold exactly `count` pages."""
    return [(rows, count // rows) for rows in range(1, count + 1) if count % rows == 0]


def _cells(sheet: tuple[float, float], grid: tuple[int, int], margin: float, gap: float) -> tuple[float, float]:
    rows, columns = grid
    return (sheet[0] - 2 * margin - (columns - 1) * gap) / columns, (sheet[1] - 2 * margin - (rows - 1) * gap) / rows


def choose_layout(page: tuple[float, float], paper: tuple[float, float], count: int, orientation: str,
                  margin: float, gap: float) -> tuple[tuple[float, float], tuple[int, int]]:
    """The sheet size and grid that show `page`-shaped pages largest. Portrait wins ties."""
    short, long = sorted(paper)
    sheets = {"portrait": [(short, long)], "landscape": [(long, short)], "auto": [(short, long), (long, short)]}[orientation]
    best, best_scale = None, -1.0
    for sheet in sheets:
        for grid in _grids(count):
            width, height = _cells(sheet, grid, margin, gap)
            scale = min(width / page[0], height / page[1]) if width > 0 and height > 0 else 0
            if scale > best_scale + 1e-9:
                best, best_scale = (sheet, grid), scale
    assert best is not None
    return best


def booklet_order(count: int, rtl: bool = False) -> list[tuple[int, int]]:
    """For a page count that is a multiple of four, the (left, right) page indexes of each printed side.

    Sides alternate front, back, front, back. Printed double-sided and folded
    in half as a stack, the pages read in order.
    """
    sides = []
    for sheet in range(count // 4):
        front = (count - 1 - 2 * sheet, 2 * sheet)
        back = (2 * sheet + 1, count - 2 - 2 * sheet)
        for left, right in (front, back):
            sides.append((right, left) if rtl else (left, right))
    return sides


class _Placed:
    """A source page as a form XObject in display coordinates."""

    def __init__(self, pdf: pikepdf.Pdf, page: pikepdf.Page):
        frame, self.width, self.height = core._display_frame(page)
        self.to_display = pikepdf.Matrix(*frame).inverse()
        box = pikepdf.Matrix(*frame).transform(pikepdf.Rectangle(0, 0, self.width, self.height))
        original = page.as_form_xobject(handle_transformations=False)
        # qpdf provides the form's data lazily from the page; copy it so the
        # form no longer depends on a page that is removed afterwards.
        self.form = pdf.make_stream(original.read_bytes())
        for key, item in original.items():
            if key not in ("/Length", "/Filter", "/DecodeParms"):
                self.form[key] = item
        self.form.BBox = [box.llx, box.lly, box.urx, box.ury]


def _draw(placed: _Placed, name: str, cell: tuple[float, float, float, float], borders: bool) -> bytes:
    x, y, width, height = cell
    scale = min(width / placed.width, height / placed.height)
    drawn_width, drawn_height = placed.width * scale, placed.height * scale
    left, bottom = x + (width - drawn_width) / 2, y + (height - drawn_height) / 2
    matrix = placed.to_display @ pikepdf.Matrix().scaled(scale, scale) @ pikepdf.Matrix().translated(left, bottom)
    content = b"q " + matrix.encode() + b" cm /" + name.encode() + b" Do Q\n"
    if borders:
        content += f"q {BORDER_WIDTH} w {BORDER_GRAY} G {left:.3f} {bottom:.3f} {drawn_width:.3f} {drawn_height:.3f} re S Q\n".encode()
    return content


def _sheet(pdf: pikepdf.Pdf, size: tuple[float, float], slots: Sequence[_Placed | None], grid: tuple[int, int],
           settings: Imposition, turned: bool = False) -> None:
    rows, columns = grid
    width, height = _cells(size, grid, settings.margin, settings.gap)
    content, forms = b"", {}
    for slot, placed in enumerate(slots):
        if placed is None:
            continue
        row, column = divmod(slot, columns) if settings.order == "across" or settings.mode == "booklet" else (slot % rows, slot // rows)
        if settings.rtl and settings.mode == "nup":
            column = columns - 1 - column
        x = settings.margin + column * (width + settings.gap)
        y = size[1] - settings.margin - (row + 1) * height - row * settings.gap
        name = f"P{slot}"
        forms[name] = placed.form
        content += _draw(placed, name, (x, y, width, height), settings.borders)
    if turned:
        content = f"q -1 0 0 -1 {size[0]:.3f} {size[1]:.3f} cm\n".encode() + content + b"Q\n"
    sheet = pdf.add_blank_page(page_size=size)
    sheet.Resources = pikepdf.Dictionary(XObject=pikepdf.Dictionary({"/" + key: value for key, value in forms.items()}))
    sheet.Contents = pdf.make_stream(content)


def impose(data: bytes, spec: str, name: str = "document.pdf", password: str = "") -> bytes:
    settings = parse(spec)
    with core._open(data, name, password) as src:
        numbers = _page_numbers(settings.pages, len(src.pages))
        try:
            # Field values and markup become page content so they still show once scaled.
            src.generate_appearance_streams()
            src.flatten_annotations("all")
        except (pikepdf.PdfError, RuntimeError, ValueError, TypeError):
            raise core.PdfToolError(f"The annotations or form fields in {name} could not be prepared for printing.") from None
        distinct = list(dict.fromkeys(numbers))
        with pikepdf.new() as out:
            out.add_pages_from(src, pages=[n - 1 for n in distinct])
            placed = {n: _Placed(out, page) for n, page in zip(distinct, list(out.pages), strict=True)}
            first = placed[numbers[0]]
            paper = (first.width, first.height) if settings.paper == "source" else tuple(v * MM for v in PAPERS_MM[settings.paper])
            sequence: list[_Placed | None] = [placed[n] for n in numbers]

            if settings.mode == "booklet":
                long, short = max(paper), min(paper)
                size, grid = (long, short), (1, 2)
                sequence += [None] * (-len(sequence) % 4)
                sides = [[sequence[left], sequence[right]] for left, right in booklet_order(len(sequence), settings.rtl)]
            else:
                if settings.repeat:
                    sequence = [page for page in sequence for _ in range(settings.per_sheet)]
                size, grid = choose_layout((first.width, first.height), paper, settings.per_sheet, settings.orientation, settings.margin, settings.gap)
                sides = [sequence[i:i + settings.per_sheet] for i in range(0, len(sequence), settings.per_sheet)]

            cell = _cells(size, grid, settings.margin, settings.gap)
            if min(cell) < MIN_CELL:
                raise core.PdfToolError("The margin and gap leave too little room for the pages. Make them smaller or choose fewer pages per sheet.")
            for index, slots in enumerate(sides):
                _sheet(out, size, slots, grid, settings, turned=settings.mode == "booklet" and settings.long_edge and index % 2 == 1)
            del out.pages[:len(distinct)]
            return core._save(out, password if src.is_encrypted else "")
