"""Running text fields and literal, paginated text documents."""

import re
from datetime import date
from functools import lru_cache
from io import BytesIO
from pathlib import Path

from pdfer import core
from pdfer.developer.model import Download

FIELDS = re.compile(r"\{(filename|date|page|pages)\}")
PAPER = {"A4": (595.276, 841.89), "Letter": (612, 792), "Legal": (612, 1008)}


def _date(values):
    try:
        chosen = date.fromisoformat(values.text("date")) if values.text("date") else date.today()
    except ValueError:
        raise ValueError("Choose a valid calendar date.") from None
    formats = {
        "YYYY-MM-DD": chosen.isoformat(), "DD/MM/YYYY": chosen.strftime("%d/%m/%Y"),
        "MM/DD/YYYY": chosen.strftime("%m/%d/%Y"), "Month D, YYYY": f"{chosen:%B} {chosen.day}, {chosen.year}",
        "D Month YYYY": f"{chosen.day} {chosen:%B} {chosen.year}",
    }
    return formats[values.text("format")]


def _stamp(values, templates, suffix):
    file = values.file()
    name = Path(file.name.replace("\\", "/")).name
    password = values.text("password")
    chosen = _date(values)
    templates = [(position, text.strip()) for position, text in templates if text.strip()]
    if not templates or any(len(text) > 500 or "\n" in text for _, text in templates):
        raise ValueError("Enter at least one single-line field of up to 500 characters.")
    with core._open(file.content, name, password) as pdf:
        pages = range(1, len(pdf.pages) + 1)
        if values.text("pages").strip():
            pages = sorted({p for a, b in core.parse_ranges(values.text("pages"), len(pdf.pages)) for p in range(a, b + 1)})
        painter = core._Painter(pdf, ())
        for number in pages:
            page = pdf.pages[number - 1]
            _, width, height = core._display_frame(page)
            unit = core._region_unit(page)
            fields = {"filename": name, "date": chosen, "page": str(number), "pages": str(len(pdf.pages))}
            edits = []
            for position, template in templates:
                text = FIELDS.sub(lambda m, fields=fields: fields[m[1]], template)
                style = core.StampStyle(position=position, margin=min(24, min(width, height) * unit / 10),
                                        size=10, color=(0.12, 0.12, 0.12), family="sans")
                edits.append(core._place_stamp(number, width, height, unit, style, text))
            painter.paint(page, edits)
        painter.finish()
        output = core._save(pdf, password if pdf.is_encrypted else "", min_version="1.4")
    return Download(f"{Path(name).stem}_{suffix}.pdf", output, "application/pdf")


def header_footer(values):
    return _stamp(values, [(f"top-{values.text('headerAlign').lower()}", values.text("header")),
                           (f"bottom-{values.text('footerAlign').lower()}", values.text("footer"))], "header_footer")


def add_date(values):
    return _stamp(values, [(values.text("placement").lower().replace(" ", "-"), "{date}")], "dated")


@lru_cache(maxsize=1)
def _text_font():
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    name = "PdferPlainText"
    pdfmetrics.registerFont(TTFont(name, str(Path(__file__).with_name("fonts") / "DejaVuSansMono.ttf")))
    return name


def plain_text(values):
    import unicodedata

    import regex
    from reportlab.pdfbase.pdfmetrics import getFont, stringWidth
    from reportlab.pdfgen.canvas import Canvas

    text = values.text()
    name = "text"
    if values.files:
        file = values.file()
        name = Path(file.name.replace("\\", "/")).stem
        try:
            encoding = "utf-16" if file.content.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
            text = file.content.decode(encoding)
        except UnicodeError:
            raise ValueError("Save the text file as UTF-8 or UTF-16 and try again.") from None
    if not text.strip() or len(text) > 2_000_000:
        raise ValueError("Provide between 1 and 2 million characters of plain text.")
    width, height = PAPER[values.text("paper")]
    size = int(values.text("size"))
    margin, leading = 42, size * 1.45
    output = BytesIO()
    canvas = Canvas(output, pagesize=(width, height), pageCompression=1)
    font = _text_font()
    character_widths = getFont(font).face.charWidths
    if any(ord(c) >= 32 and (ord(c) not in character_widths or unicodedata.bidirectional(c) in {"R", "AL"}) for c in set(text)):
        raise ValueError("This text needs system font support. Choose Preview document, then Print or save as PDF to preserve its characters and script direction.")
    canvas.setTitle(name)
    canvas.setFont(font, size)
    max_width = width - margin * 2
    y = height - margin - size

    def line(value):
        nonlocal y
        if y < margin:
            canvas.showPage()
            canvas.setFont(font, size)
            y = height - margin - size
        canvas.drawString(margin, y, value)
        y -= leading

    @lru_cache(maxsize=2048)
    def advance(cluster):
        return stringWidth(cluster, font, size)

    for index, section in enumerate(text.replace("\r\n", "\n").replace("\r", "\n").split("\f")):
        if index:
            canvas.showPage()
            canvas.setFont(font, size)
            y = height - margin - size
        for original in section.split("\n"):
            chunk, used = [], 0
            for cluster in regex.findall(r"\X", original.expandtabs(4)):
                length = advance(cluster)
                if chunk and used + length > max_width:
                    line("".join(chunk))
                    chunk, used = [], 0
                chunk.append(cluster)
                used += length
            line("".join(chunk))
    canvas.save()
    return Download(f"{name}.pdf", output.getvalue(), "application/pdf")
