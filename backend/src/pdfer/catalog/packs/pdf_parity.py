"""PDF catalog entry points. Interactive tools share the main PDF workspaces."""

from pdfer.developer.model import Tool, area, choice, field_spec, upload
from pdfer.pdf_publishing import add_date, header_footer, plain_text

GROUP = "PDF"

WORKSPACES = {
    "pdf-studio": "PDF Studio", "pdf-editor": "PDF Editor", "pdf-viewer": "PDF Viewer",
    "pdf-split": "Split PDF", "pdf-reverse": "Reverse Pages", "pdf-annotate": "PDF Annotator",
    "pdf-sign": "Sign PDF", "pdf-to-images": "PDF to Images", "pdf-screenshot": "PDF Screenshot",
    "pdf-delete-blank": "Remove Pages by Range", "pdf-compare": "Compare PDFs", "pdf-redact": "Redact PDF",
    "pdf-structure": "PDF Structure Inspector", "pdf-page-dimensions": "PDF Page Size & Orientation",
    "pdf-to-webp": "PDF to WebP", "pdf-extract-odd-even": "Extract Odd or Even Pages",
    "pdf-change-password": "Change PDF Password", "pdf-crop": "Crop PDF", "pdf-resize": "Resize PDF Pages",
}

PDF = upload("PDF document", accept=".pdf,application/pdf")
PASSWORD = field_spec("password", "Opening password (if needed)", "password")
DATE = field_spec("date", "Date (blank uses today)", "date")
FORMAT = choice("format", "Date format", ["YYYY-MM-DD", "DD/MM/YYYY", "MM/DD/YYYY", "Month D, YYYY", "D Month YYYY"])
PAGES = field_spec("pages", "Pages (blank includes all)", hint="For example 1-3, 7")
ALIGN = ["Left", "Center", "Right"]
TOOLS = [Tool(slug, title, None, [upload("Original and revised PDFs", multiple=True, accept=".pdf,application/pdf") if slug == "pdf-compare" else PDF])
         for slug, title in WORKSPACES.items()] + [
    Tool("pdf-header-footer", "PDF Header & Footer", header_footer, [
        PDF, field_spec("header", "Header", default="{filename}"), choice("headerAlign", "Header alignment", ALIGN),
        field_spec("footer", "Footer", default="Page {page} of {pages}"), choice("footerAlign", "Footer alignment", ALIGN, "Center"),
        DATE, FORMAT, PAGES, PASSWORD,
    ], "Download PDF", "Use {filename}, {date}, {page} and {pages} in either field."),
    Tool("pdf-add-date", "Add Date to PDF", add_date, [
        PDF, DATE, FORMAT, choice("placement", "Position", ["Top left", "Top center", "Top right", "Bottom left", "Bottom center", "Bottom right"], "Bottom right"),
        PAGES, PASSWORD,
    ], "Download dated PDF"),
    Tool("text-to-pdf", "Text to PDF", plain_text, [
        area("Plain text"), upload("TXT file (overrides pasted text)", accept=".txt,text/plain"),
        choice("paper", "Page size", ["A4", "Letter", "Legal"]), choice("size", "Font size", ["9", "11", "14", "18"], "11"),
    ], "Download PDF"),
]
