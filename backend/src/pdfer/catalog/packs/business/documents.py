"""Paginated, selectable-text business documents with deterministic monetary totals."""

import datetime as dt
from dataclasses import dataclass
from decimal import Decimal, localcontext
from functools import lru_cache
from io import BytesIO
from itertools import groupby
import json
import os
from pathlib import Path
import re
from threading import Lock
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4, letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont, TTFError
from reportlab.platypus import (
    KeepTogether,
    LongTable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from pdfer.developer.model import Download, Tool, area, choice, field_spec
from pdfer.fonts import FONT_DIR
from .calculators import CURRENCY, amount, currency_code, money, rounded


@dataclass(frozen=True)
class DocumentType:
    slug: str
    tool: str
    title: str
    code: str
    sender: str
    recipient: str
    second_date: str = ""
    mode: str = "sale"


DOCUMENTS = (
    DocumentType(
        "invoice-generator", "Invoice Generator", "Invoice", "INV", "From", "Bill to", "Payment due"
    ),
    DocumentType(
        "receipt-generator",
        "Receipt Generator",
        "Receipt",
        "RCT",
        "Issued by",
        "Received from",
        mode="receipt",
    ),
    DocumentType(
        "quote-generator",
        "Quote / Estimate Generator",
        "Estimate",
        "EST",
        "Prepared by",
        "Prepared for",
        "Valid through",
    ),
    DocumentType(
        "bill-generator", "Simple Bill Generator", "Bill", "BILL", "From", "Billed to", "Payment due"
    ),
    DocumentType(
        "expense-report",
        "Expense Report",
        "Expense report",
        "EXP",
        "Submitted by",
        "Submitted to",
        mode="expense",
    ),
    DocumentType(
        "packing-slip", "Packing Slip", "Packing slip", "PACK", "Shipped by", "Ship to", mode="packing"
    ),
    DocumentType(
        "invoice-hours",
        "Timesheet to Invoice",
        "Timesheet invoice",
        "TIME",
        "From",
        "Bill to",
        "Payment due",
        "hours",
    ),
    DocumentType(
        "purchase-order",
        "Purchase Order Generator",
        "Purchase order",
        "PO",
        "Buyer",
        "Supplier",
        "Required by",
    ),
    DocumentType(
        "proforma-invoice", "Proforma Invoice", "Proforma invoice", "PRO", "Seller", "Buyer", "Valid through"
    ),
    DocumentType("credit-note", "Credit Note", "Credit note", "CR", "Issued by", "Credit to", mode="credit"),
)

EXAMPLES = {
    "sale": [{"description": "Consulting services", "quantity": "2", "price": "125.00"}],
    "expense": [{"date": "", "category": "Travel", "description": "Train fare", "amount": "32.50"}],
    "hours": [{"date": "", "description": "Design consultation", "quantity": "3.5", "price": "85.00"}],
    "packing": [{"sku": "ITEM-01", "description": "Sample parcel", "quantity": "2"}],
}
INK = colors.HexColor("#20332F")
TEAL = colors.HexColor("#235E55")
MUTED = colors.HexColor("#52635F")
LINE = colors.HexColor("#CBD9D4")
PALE = colors.HexColor("#E8F1ED")
FONT = "PdferBusinessSans"
FONT_LOCK = Lock()


def ensure_font():
    with FONT_LOCK:
        if FONT not in pdfmetrics.getRegisteredFontNames():
            pdfmetrics.registerFont(TTFont(FONT, str(FONT_DIR / "DejaVuSans.ttf")))


@lru_cache(maxsize=1)
def fallback_paths():
    """Additional pdfer fonts and common embeddable TrueType system fonts."""
    windows = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"
    candidates = [
        *(p for p in sorted(FONT_DIR.glob("*.ttf")) if p.name != "DejaVuSans.ttf"),
        Path("/System/Library/Fonts/Supplemental/Arial Unicode.ttf"),
        Path("/Library/Fonts/Arial Unicode.ttf"),
        Path("/System/Library/Fonts/Supplemental/Songti.ttc"),
        windows / "msyh.ttc",
        windows / "malgun.ttf",
        windows / "msgothic.ttc",
        Path("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"),
        Path("/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf"),
    ]
    return tuple(dict.fromkeys(p.resolve() for p in candidates if p.is_file()))


@lru_cache(maxsize=None)
def fallback_face(index):
    alias = f"PdferBusinessFallback{index}"
    with FONT_LOCK:
        try:
            if alias not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont(alias, str(fallback_paths()[index])))
            return pdfmetrics.getFont(alias)
        except (TTFError, OSError):
            return None


@lru_cache(maxsize=8192)
def font_for(character):
    if character.isspace() or pdfmetrics.getFont(FONT).face.charToGlyph.get(ord(character)):
        return FONT
    for index in range(len(fallback_paths())):
        face = fallback_face(index)
        if face is not None and face.face.charToGlyph.get(ord(character)):
            return face.fontName
    raise ValueError(
        f"No installed PDF font covers {character!r} (U+{ord(character):04X}). Add a suitable TrueType font to pdfer's fonts folder."
    )


def paragraph_markup(text):
    # Embed fallback glyphs as selectable text and never interpret user markup.
    parts = []
    for font, group in groupby(text, key=font_for):
        escaped = escape("".join(group)).replace("\n", "<br/>")
        parts.append(escaped if font == FONT else f'<font name="{font}">{escaped}</font>')
    return "".join(parts)


def checked_text(value, label, limit=2200):
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError(f"{label} must be text of at most {limit} characters.")
    if any(ord(c) < 32 and c not in "\n\r\t" for c in value):
        raise ValueError(f"Remove control characters from {label}.")
    return value.replace("\r\n", "\n").replace("\r", "\n").strip()


def date_label(raw, label, *, default=""):
    value = raw.strip()
    if not value:
        return default
    try:
        return dt.date.fromisoformat(value).isoformat()
    except ValueError:
        raise ValueError(f"Use a valid YYYY-MM-DD date for {label}.") from None


def read_items(raw, kind):
    try:
        items = json.loads(raw, parse_float=Decimal)
    except ValueError:
        raise ValueError("Enter the line items as a JSON array.") from None
    if not isinstance(items, list) or not 1 <= len(items) <= 500:
        raise ValueError("Add between 1 and 500 line items.")
    result = []
    for index, item in enumerate(items, 1):
        if not isinstance(item, dict):
            raise ValueError(f"Line {index} must be an item.")
        description = checked_text(item.get("description", ""), f"line {index} description", 1100)
        if not description:
            raise ValueError(f"Add a description on line {index}.")
        row = {"description": description}
        if kind in ("expense", "hours"):
            row["date"] = date_label(checked_text(item.get("date", ""), "line date", 10), f"line {index}")
        if kind == "expense":
            row["category"] = checked_text(item.get("category", ""), "expense category", 100)
            row["amount"] = rounded(amount(item.get("amount", ""), f"amount on line {index}"))
        else:
            row["quantity"] = amount(item.get("quantity", "1"), f"quantity on line {index}", positive=True)
            if kind == "packing":
                row["sku"] = checked_text(item.get("sku", ""), "SKU", 100)
            else:
                row["price"] = amount(item.get("price", ""), f"unit price on line {index}")
                row["amount"] = rounded(row["quantity"] * row["price"])
        result.append(row)
    return result


def financial_totals(v, items, mode):
    subtotal = sum((item["amount"] for item in items), Decimal(0))
    if mode == "expense":
        return [("Reimbursement requested", subtotal)]
    raw_discount = amount(v.text("discount"), "discount")
    if v.text("discount_kind") == "Fixed amount":
        discount = rounded(raw_discount)
    else:
        if raw_discount > 100:
            raise ValueError("Discount cannot exceed 100%.")
        discount = rounded(subtotal * raw_discount / 100)
    if discount > subtotal:
        raise ValueError("Discount cannot exceed the subtotal.")
    tax_rate = amount(v.text("tax"), "tax percentage")
    tax = rounded((subtotal - discount) * tax_rate / 100)
    total = subtotal - discount + tax
    label = {"credit": "Credit total", "receipt": "Total paid"}.get(mode, "Total")
    lines = [("Subtotal", subtotal)]
    if discount:
        lines.append(("Discount", -discount))
    if tax_rate:
        lines.append((f"Tax ({tax_rate:f}%)", tax))
    return [*lines, (label, total)]


def quantity(n):
    value = format(n, "f")
    return value.rstrip("0").rstrip(".") if "." in value else value


def create_pdf(v, doc):
    ensure_font()
    with localcontext() as context:
        context.prec = 60
        items = read_items(v.text("items"), doc.mode)
        totals = [] if doc.mode == "packing" else financial_totals(v, items, doc.mode)
    number = checked_text(v.text("number"), "document number", 100)
    sender = checked_text(v.text("sender"), doc.sender)
    recipient = checked_text(v.text("recipient"), doc.recipient)
    if not number or not sender or not recipient:
        raise ValueError("Enter the document number and both parties.")
    issued = date_label(v.text("issued"), "issue date", default=dt.date.today().isoformat())
    second_date = date_label(v.text("second_date"), doc.second_date) if doc.second_date else ""
    reference = checked_text(v.text("reference"), "reference", 200)
    notes = checked_text(v.text("notes"), "notes", 6000)
    payment = checked_text(v.text("payment"), "payment method", 100)
    currency = currency_code(v.text("currency")) if totals else ""
    paper = letter if v.text("paper") == "Letter" else A4
    buf = BytesIO()
    margin = 18 * mm
    pdf = SimpleDocTemplate(
        buf,
        pagesize=paper,
        leftMargin=margin,
        rightMargin=margin,
        topMargin=17 * mm,
        bottomMargin=20 * mm,
        title=f"{doc.title} {number}",
        author=sender.splitlines()[0],
        pageCompression=1,
    )
    width = pdf.width - 12  # reportlab's standard frame has a 6 pt inset on each side
    body = ParagraphStyle("body", fontName=FONT, fontSize=9.5, leading=14, textColor=INK, splitLongWords=True)
    label = ParagraphStyle("section", parent=body, fontSize=8, leading=12, textColor=TEAL, spaceAfter=4)
    title = ParagraphStyle("title", parent=body, fontSize=27, leading=34, textColor=INK, spaceAfter=5)
    small = ParagraphStyle("small", parent=body, fontSize=8.2, leading=12, textColor=MUTED)
    right = ParagraphStyle("numeric", parent=body, alignment=TA_RIGHT)
    head = ParagraphStyle("column", parent=label, textColor=colors.white, spaceAfter=0, fontSize=8.2)

    def p(text, style=body):
        return Paragraph(paragraph_markup(str(text)), style)

    story = [p(doc.title, title), p(f"{number}   ·   {issued}", small), Spacer(1, 8 * mm)]
    parties = Table(
        [[[p(doc.sender, label), p(sender)], [p(doc.recipient, label), p(recipient)]]],
        colWidths=[width * 0.5, width * 0.5],
        hAlign="LEFT",
        splitByRow=1,
        splitInRow=1,
    )
    parties.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 12),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
                ("LINEBELOW", (0, 0), (-1, -1), 0.65, LINE),
            ]
        )
    )
    story.extend([parties, Spacer(1, 3 * mm)])
    metadata = [
        (doc.second_date, second_date),
        ("Original invoice" if doc.mode == "credit" else "Reference", reference),
        ("Payment method", payment if doc.mode == "receipt" else ""),
    ]
    story.extend(p(f"{k}   {val}", small) for k, val in metadata if val)
    story.append(Spacer(1, 4 * mm))

    if doc.mode == "expense":
        cols = ["Date", "Category", "Expense", "Amount"]
        fractions = [0.17, 0.19, 0.42, 0.22]
        values = [
            [row["date"], row["category"], row["description"], money(row["amount"], currency)]
            for row in items
        ]
        numeric = {3}
    elif doc.mode == "packing":
        cols = ["SKU", "Description", "Quantity"]
        fractions = [0.22, 0.62, 0.16]
        values = [[row["sku"], row["description"], quantity(row["quantity"])] for row in items]
        numeric = {2}
    elif doc.mode == "hours":
        cols = ["Date", "Work performed", "Hours", "Rate", "Amount"]
        fractions = [0.17, 0.34, 0.09, 0.18, 0.22]
        values = [
            [
                row["date"],
                row["description"],
                quantity(row["quantity"]),
                money(row["price"], currency),
                money(row["amount"], currency),
            ]
            for row in items
        ]
        numeric = {2, 3, 4}
    else:
        cols = ["Description", "Quantity", "Unit price", "Amount"]
        fractions = [0.44, 0.12, 0.20, 0.24]
        values = [
            [
                row["description"],
                quantity(row["quantity"]),
                money(row["price"], currency),
                money(row["amount"], currency),
            ]
            for row in items
        ]
        numeric = {1, 2, 3}
    grid = LongTable(
        [[p(c, head) for c in cols]]
        + [[p(s, right if i in numeric else body) for i, s in enumerate(row)] for row in values],
        colWidths=[width * n for n in fractions],
        repeatRows=1,
        hAlign="LEFT",
        splitByRow=1,
        splitInRow=1,
    )
    grid.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), TEAL),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F6F9F7")]),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ("LINEBELOW", (0, -1), (-1, -1), 0.5, LINE),
            ]
        )
    )
    story.append(grid)
    if totals:
        summary = Table(
            [[p(key), p(money(val, currency), right)] for key, val in totals],
            colWidths=[width * 0.35, width * 0.25],
            hAlign="RIGHT",
        )
        summary.setStyle(
            TableStyle(
                [
                    ("LEFTPADDING", (0, 0), (-1, -1), 8),
                    ("TOPPADDING", (0, 0), (-1, -1), 5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ("BACKGROUND", (0, -1), (-1, -1), PALE),
                ]
            )
        )
        story.append(KeepTogether([Spacer(1, 4 * mm), summary]))
    if notes:
        story.extend([Spacer(1, 6 * mm), p("Notes", label), p(notes)])

    def footer(canvas, layout):
        canvas.saveState()
        canvas.setStrokeColor(LINE)
        canvas.line(margin, 14 * mm, paper[0] - margin, 14 * mm)
        canvas.setFillColor(MUTED)
        canvas.setFont(FONT, 8)
        canvas.drawString(margin, 9 * mm, doc.title)
        canvas.drawRightString(paper[0] - margin, 9 * mm, f"Page {layout.page}")
        canvas.restoreState()

    pdf.build(story, onFirstPage=footer, onLaterPages=footer)
    stem = re.sub(r"[^A-Za-z0-9_-]+", "-", number).strip("-") or "document"
    return Download(f"{doc.code.lower()}-{stem}.pdf", buf.getvalue(), "application/pdf")


def document_tool(doc):
    fields = [
        field_spec("number", "Document number", default=doc.code + "-001"),
        field_spec("issued", "Issue date", "date"),
        area(doc.sender, "Northline Studio", "sender"),
        area(doc.recipient, "Example Company", "recipient"),
    ]
    if doc.second_date:
        fields.append(field_spec("second_date", doc.second_date, "date"))
    fields.append(
        field_spec("reference", "Original invoice number" if doc.mode == "credit" else "Reference (optional)")
    )
    if doc.mode == "receipt":
        fields.append(field_spec("payment", "Payment method", default="Bank transfer"))
    example = EXAMPLES.get(doc.mode, EXAMPLES["sale"])
    fields.append(area("Line items", json.dumps(example, ensure_ascii=False, indent=2), "items"))
    if doc.mode != "packing":
        fields.append(CURRENCY)
        if doc.mode != "expense":
            fields.extend(
                [
                    field_spec("tax", "Tax (%)", "number", 0),
                    choice("discount_kind", "Discount type", ["Percent", "Fixed amount"]),
                    field_spec("discount", "Discount", "number", 0),
                ]
            )
    fields.extend([area("Notes", "", "notes"), choice("paper", "Paper", ["A4", "Letter"])])
    return Tool(doc.slug, doc.tool, lambda v: create_pdf(v, doc), fields, "Generate PDF")


DOCUMENT_TOOLS = [document_tool(doc) for doc in DOCUMENTS]
