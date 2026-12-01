"""HTTP API for the local web app.

Most endpoints are plain `def` so FastAPI runs CPU-bound PDF work in a thread
pool. OCR and compression watch disconnects to cancel their local work.
"""

import argparse
import asyncio
import json
import mimetypes
import threading
import webbrowser
import zipfile
from collections.abc import Sequence
from io import BytesIO
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote

from pdfer.cancellation import Cancelled
from pdfer.catalog.routes import router as catalog_router
from pdfer.developer.routes import router as developer_router

import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from pdfer import attachments, bookmarks, core, fonts, forms, imposition, inspection, metadata, ocr, office, photos, redactions, sanitize, signatures

# pdfplumber and pyHanko take a while to import; load them on first use so the app starts quickly.


def _tables():
    from pdfer import tables
    return tables


def _certsign():
    from pdfer import certsign
    return certsign


FRONTEND_DIST = Path(__file__).resolve().parents[3] / "frontend" / "dist"

app = FastAPI(title="pdfer")
app.include_router(developer_router)
app.include_router(catalog_router)


@app.exception_handler(core.PdfToolError)
def _tool_error(_: Request, exc: core.PdfToolError) -> JSONResponse:
    return JSONResponse(status_code=400, content={"detail": str(exc)})


@app.exception_handler(signatures.StoreError)
def _signature_store_error(_: Request, exc: signatures.StoreError) -> JSONResponse:
    return JSONResponse(status_code=503, content={"detail": str(exc)})


def _signature_access(request: Request) -> None:
    """Keep persistent signature data accessible only to this local app."""
    origin = request.headers.get("origin")
    if (request.url.hostname not in ("127.0.0.1", "localhost", "::1")
            or request.headers.get("sec-fetch-site") == "cross-site"
            or (origin is not None and origin != str(request.base_url).rstrip("/"))):
        raise HTTPException(403, "Open signatures from the local pdfer app.")


_SIGNATURE_HEADERS = {"Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin", "X-Content-Type-Options": "nosniff"}


@app.get("/api/workspace/signatures/usage")
def signature_storage_usage(request: Request) -> Response:
    _signature_access(request)
    return JSONResponse(signatures.library_usage(), headers=_SIGNATURE_HEADERS)


@app.delete("/api/workspace/signatures")
def clear_local_signatures(request: Request) -> Response:
    _signature_access(request)
    if request.headers.get("x-pdfer-confirm") != "erase-local-data":
        raise HTTPException(400, "Confirm clearing local data first.")
    signatures.clear_library()
    return Response(status_code=204, headers=_SIGNATURE_HEADERS)


@app.get("/api/signatures")
def signature_list(request: Request) -> Response:
    _signature_access(request)
    return JSONResponse(signatures.list_signatures(), headers=_SIGNATURE_HEADERS)


@app.post("/api/signatures/prepare")
def signature_prepare(request: Request, file: UploadFile, remove_white: Annotated[bool, Form()] = False) -> Response:
    _signature_access(request)
    image = core.prepare_signature(file.file.read(core.MAX_SIGNATURE_UPLOAD + 1), remove_white=remove_white)
    return Response(image.data, media_type="image/png", headers={**_SIGNATURE_HEADERS, "X-Image-Width": str(image.width), "X-Image-Height": str(image.height)})


@app.post("/api/signatures")
def signature_save(request: Request, file: UploadFile, name: Annotated[str, Form()]) -> Response:
    _signature_access(request)
    name = signatures.validate_name(name)
    image = core.prepare_signature(file.file.read(core.MAX_SIGNATURE_UPLOAD + 1), trim=False)
    return JSONResponse(signatures.save_signature(name, image), status_code=201, headers=_SIGNATURE_HEADERS)


@app.get("/api/signatures/{identifier}/image")
def signature_image(request: Request, identifier: str) -> Response:
    _signature_access(request)
    data = signatures.read_signature(identifier)
    if data is None:
        raise HTTPException(404, "That saved signature was not found.")
    return Response(data, media_type="image/png", headers=_SIGNATURE_HEADERS)


@app.delete("/api/signatures/{identifier}")
def signature_delete(request: Request, identifier: str) -> Response:
    _signature_access(request)
    if not signatures.delete_signature(identifier):
        raise HTTPException(404, "That saved signature was not found.")
    return Response(status_code=204, headers=_SIGNATURE_HEADERS)


def _download(data: bytes, filename: str, media_type: str) -> Response:
    ascii_name = filename.encode("ascii", "replace").decode().replace('"', "")
    disposition = f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename)}"
    return Response(data, media_type=media_type, headers={"Content-Disposition": disposition, "Cache-Control": "no-store"})


@app.post("/api/forms/read")
def read_forms(file: UploadFile, password: Annotated[str, Form()] = "") -> Response:
    return JSONResponse(forms.read(file.file.read(), file.filename or "document.pdf", password), headers={"Cache-Control": "no-store"})


@app.post("/api/forms/fill")
def fill_forms(file: UploadFile, values: Annotated[str, Form()], flatten: Annotated[bool, Form()] = False, password: Annotated[str, Form()] = "") -> Response:
    return _download(forms.fill(file.file.read(), values, flatten, file.filename or "document.pdf", password), f"{_stem(file.filename)}_filled.pdf", "application/pdf")


@app.post("/api/forms/create")
def create_forms(file: UploadFile, fields: Annotated[str, Form()], remove: Annotated[str, Form()] = "", password: Annotated[str, Form()] = "") -> Response:
    """Add the `fields` (a JSON list, possibly empty) and remove the existing fields whose IDs are in `remove` (a JSON list)."""
    return _download(forms.create(file.file.read(), fields, file.filename or "document.pdf", password, remove), f"{_stem(file.filename)}_form.pdf", "application/pdf")


@app.post("/api/bookmarks/read")
def read_bookmarks(file: UploadFile, password: Annotated[str, Form()] = "") -> Response:
    return JSONResponse(bookmarks.read(file.file.read(), file.filename or "document.pdf", password), headers={"Cache-Control": "no-store"})


@app.post("/api/bookmarks")
def write_bookmarks(file: UploadFile, entries: Annotated[str, Form()], password: Annotated[str, Form()] = "") -> Response:
    return _download(bookmarks.write(file.file.read(), entries, file.filename or "document.pdf", password), f"{_stem(file.filename)}_bookmarks.pdf", "application/pdf")


@app.post("/api/metadata/read")
def read_metadata(file: UploadFile, password: Annotated[str, Form()] = "") -> Response:
    return JSONResponse(metadata.read(file.file.read(), file.filename or "document.pdf", password), headers={"Cache-Control": "no-store"})


@app.post("/api/metadata")
def write_metadata(file: UploadFile, changes: Annotated[str, Form()] = "{}", clear: Annotated[bool, Form()] = False, password: Annotated[str, Form()] = "") -> Response:
    return _download(metadata.write(file.file.read(), changes, clear, file.filename or "document.pdf", password), f"{_stem(file.filename)}_metadata.pdf", "application/pdf")


@app.post("/api/sanitize/read")
def read_sanitize(file: UploadFile, password: Annotated[str, Form()] = "") -> Response:
    """How much of each removable kind of content the PDF holds; see `sanitize.scan`."""
    return JSONResponse(sanitize.inspect(file.file.read(), file.filename or "document.pdf", password), headers={"Cache-Control": "no-store"})


@app.post("/api/sanitize")
def sanitize_pdf(file: UploadFile, remove: Annotated[list[str], Form()], password: Annotated[str, Form()] = "") -> Response:
    """A copy without the chosen kinds of content; `X-Sanitize-Report` gives the counts before and after."""
    out, report = sanitize.sanitize(file.file.read(), sanitize.parse_remove(remove), file.filename or "document.pdf", password)
    res = _download(out, f"{_stem(file.filename)}_clean.pdf", "application/pdf")
    res.headers["X-Sanitize-Report"] = json.dumps(report)
    return res


@app.post("/api/attachments/read")
def read_attachments(file: UploadFile, password: Annotated[str, Form()] = "") -> Response:
    return JSONResponse(attachments.read(file.file.read(), file.filename or "document.pdf", password), headers={"Cache-Control": "no-store"})


@app.post("/api/attachments/extract")
def extract_attachments(file: UploadFile, ids: Annotated[str, Form()] = "", password: Annotated[str, Form()] = "") -> Response:
    """One attachment as itself, or several (all when `ids` is empty) in a ZIP."""
    wanted = attachments.parse_ids(ids) or None
    files = attachments.extract(file.file.read(), wanted, file.filename or "document.pdf", password)
    if wanted is not None and len(files) == 1:
        return _download(files[0][1], files[0][0], "application/octet-stream")
    return _download(_zip(files), f"{_stem(file.filename)}_attachments.zip", "application/zip")


@app.post("/api/attachments")
def edit_attachments(
    file: UploadFile,
    added: Annotated[list[UploadFile] | None, File()] = None,
    descriptions: Annotated[str, Form()] = "",
    remove: Annotated[str, Form()] = "",
    password: Annotated[str, Form()] = "",
) -> Response:
    """Remove the attachments whose IDs are in `remove` (JSON list), then attach `added` with `descriptions` (JSON list)."""
    uploads = added or []
    if len(uploads) > attachments.MAX_ADDED_FILES:
        raise core.PdfToolError(f"Attach at most {attachments.MAX_ADDED_FILES} files at a time.")
    notes = attachments.parse_descriptions(descriptions, len(uploads))
    new, total = [], 0
    for upload, note in zip(uploads, notes, strict=True):
        contents = upload.file.read(attachments.MAX_FILE_BYTES + 1)
        total += len(contents)
        if len(contents) > attachments.MAX_FILE_BYTES or total > attachments.MAX_ADDED_BYTES:
            raise core.PdfToolError("Each attached file must be 100 MB or smaller, and 250 MB in total.")
        new.append((_upload_name(upload, "attachment"), contents, note))
    out = attachments.edit(file.file.read(), attachments.parse_ids(remove), new, file.filename or "document.pdf", password)
    return _download(out, f"{_stem(file.filename)}_attachments.pdf", "application/pdf")


@app.post("/api/certificates")
def create_certificate(
    name: Annotated[str, Form()], passphrase: Annotated[str, Form()],
    email: Annotated[str, Form()] = "", organization: Annotated[str, Form()] = "", years: Annotated[int, Form()] = 3,
) -> Response:
    """A new self-signed signing certificate with its private key, as a .p12 file protected by `passphrase`."""
    data = _certsign().create_certificate(name, email, organization, years, passphrase)
    return _download(data, f"{attachments.safe_name(name.strip(), 'certificate')}.p12", "application/x-pkcs12")


@app.post("/api/certificates/read")
def read_certificate(certificate: UploadFile, passphrase: Annotated[str, Form()] = "") -> Response:
    certsign = _certsign()
    info = certsign.certificate_info(certificate.file.read(certsign.MAX_CERTIFICATE_BYTES + 1), passphrase)
    return JSONResponse(info, headers={"Cache-Control": "no-store"})


@app.post("/api/sign")
def sign_pdf(
    request: Request, file: UploadFile, certificate: UploadFile,
    passphrase: Annotated[str, Form()] = "", settings: Annotated[str, Form()] = "{}", password: Annotated[str, Form()] = "",
) -> Response:
    """Sign with the certificate's key; a visible signature may show a saved signature image."""
    _signature_access(request)
    certsign = _certsign()
    out = certsign.sign(file.file.read(), certificate.file.read(certsign.MAX_CERTIFICATE_BYTES + 1), passphrase, settings,
                        file.filename or "document.pdf", password)
    return _download(out, f"{_stem(file.filename)}_signed.pdf", "application/pdf")


@app.post("/api/sign/verify")
def verify_signatures(file: UploadFile, password: Annotated[str, Form()] = "") -> Response:
    return JSONResponse(_certsign().verify(file.file.read(), file.filename or "document.pdf", password), headers={"Cache-Control": "no-store"})


@app.post("/api/pdf/markup")
def pdf_markup(file: UploadFile, marks: Annotated[str, Form()], password: Annotated[str, Form()] = "") -> Response:
    from pdfer.markup import annotate
    name = file.filename or "document.pdf"
    return _download(annotate(file.file.read(), name, password, marks), f"{_stem(name)}_annotated.pdf", "application/pdf")


@app.post("/api/redact")
def redact(pages: Annotated[list[UploadFile], File()], sizes: Annotated[str, Form()], password: Annotated[str, Form()] = "",
           source: UploadFile | None = None, marked: Annotated[str, Form()] = "") -> Response:
    if len(pages) > 1000:
        raise core.PdfToolError("Split documents longer than 1000 pages before redacting.")
    data = []
    total = 0
    for page in pages:
        limit = min(redactions.MAX_IMAGE_BYTES, redactions.MAX_TOTAL_BYTES - total)
        image = page.file.read(limit + 1)
        if len(image) > limit:
            raise core.PdfToolError("The rendered pages are too large. Use a lower resolution or split the PDF first.")
        total += len(image)
        data.append(image)
    if source is not None or marked:
        if source is None or not marked:
            raise core.PdfToolError("Supply the source and marked page numbers for selective redaction.")
        output = redactions.rebuild_selected(source.file.read(), data, sizes, marked, password)
    else:
        output = redactions.rebuild(data, sizes, password)
    return _download(output, "redacted.pdf", "application/pdf")


@app.get("/api/ocr/status")
def ocr_status(engine: Literal["tesseract", "paddleocr"] = "tesseract") -> Response:
    return JSONResponse(ocr.status(engine), headers={"Cache-Control": "no-store"})


@app.post("/api/ocr/page")
async def ocr_page(request: Request, image: UploadFile, languages: Annotated[str, Form()], dpi: Annotated[int, Form()] = 300, rotate: Annotated[bool, Form()] = False, engine: Annotated[Literal["tesseract", "paddleocr"], Form()] = "tesseract") -> Response:
    data = await image.read(ocr.MAX_IMAGE_BYTES + 1)
    if len(data) > ocr.MAX_IMAGE_BYTES:
        raise core.PdfToolError("This page image is too large. Choose 150 DPI or split the PDF first.")
    output, rotation = await ocr.recognize(data, languages, dpi, request.is_disconnected, engine, rotate=rotate)
    response = _download(output, "text.pdf", "application/pdf")
    response.headers["X-OCR-Rotation"] = str(rotation)
    return response


@app.post("/api/ocr/assemble")
def ocr_assemble(file: UploadFile, layers: Annotated[list[UploadFile], File()], pages: Annotated[str, Form()], password: Annotated[str, Form()] = "", rotations: Annotated[str, Form()] = "") -> Response:
    source = file.file.read(ocr.MAX_SOURCE_BYTES + 1)
    if len(source) > ocr.MAX_SOURCE_BYTES or len(layers) > 1000:
        raise core.PdfToolError("This PDF is too large for OCR. Split it first.")
    contents = []
    total = 0
    for layer in layers:
        limit = min(ocr.MAX_LAYER_BYTES, ocr.MAX_TOTAL_LAYERS - total)
        data = layer.file.read(limit + 1)
        if len(data) > limit:
            raise core.PdfToolError("This OCR result is too large. Split the document first.")
        contents.append(data)
        total += len(data)
    output = ocr.assemble(source, contents, pages, file.filename or "document.pdf", password, rotations=rotations)
    return _download(output, f"{_stem(file.filename)}_searchable.pdf", "application/pdf")


def _stem(filename: str | None) -> str:
    return Path(filename or "").stem or "document"


def _label(r: core.PageRange) -> str:
    start, end = r
    return f"p{start}" if start == end else f"p{start}-{end}"


def _zip(entries: list[tuple[str, bytes]]) -> bytes:
    buf = BytesIO()
    used: dict[str, int] = {}
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in entries:
            # The same range can be requested twice; keep both files.
            n = used.get(name, 0)
            used[name] = n + 1
            if n:
                name = f"{Path(name).stem} ({n + 1}){Path(name).suffix}"
            zf.writestr(name, data)
    return buf.getvalue()


@app.post("/api/merge")
def merge(files: Annotated[list[UploadFile], File()], passwords: Annotated[str, Form()] = "",
          interleave: Annotated[bool, Form()] = False, reverse_backs: Annotated[bool, Form()] = False) -> Response:
    contents = [(f.filename or f"File {i + 1}", f.file.read()) for i, f in enumerate(files)]
    parsed = None
    if passwords:
        try:
            parsed = json.loads(passwords)
        except ValueError:
            raise core.PdfToolError("Passwords must be a JSON list with one password per file.") from None
        if not isinstance(parsed, list):
            raise core.PdfToolError("Passwords must be a JSON list with one password per file.")
    output = core.merge(contents, parsed, interleave=interleave, reverse_backs=reverse_backs)
    return _download(output, "interleaved.pdf" if interleave else "merged.pdf", "application/pdf")


@app.post("/api/inspect")
def inspect_pdf(file: UploadFile, password: Annotated[str, Form()] = "") -> Response:
    report = inspection.inspect(file.file.read(), file.filename or "document.pdf", password)
    return JSONResponse(report, headers={"Cache-Control": "no-store"})


@app.post("/api/embedded-images")
def extract_images(file: UploadFile, password: Annotated[str, Form()] = "", image: Annotated[str, Form()] = "") -> Response:
    name, data = inspection.extract_images(file.file.read(), file.filename or "document.pdf", password, image)
    return _download(data, f"{_stem(file.filename)}_{name}", mimetypes.guess_type(name)[0] or "application/octet-stream")


@app.post("/api/permissions")
def restrict_permissions(file: UploadFile, owner_password: Annotated[str, Form()], printing: Annotated[bool, Form()],
                         copying: Annotated[bool, Form()], editing: Annotated[bool, Form()], password: Annotated[str, Form()] = "",
                         opening_password: Annotated[str, Form()] = "") -> Response:
    out = core.restrict_permissions(file.file.read(), owner_password, printing=printing, copying=copying, editing=editing,
                                    name=file.filename or "document.pdf", password=password, opening=opening_password)
    return _download(out, f"{_stem(file.filename)}_restricted.pdf", "application/pdf")


@app.post("/api/protect")
def protect(file: UploadFile, new_password: Annotated[str, Form()], password: Annotated[str, Form()] = "") -> Response:
    name = file.filename or "document.pdf"
    out = core.protect(file.file.read(), new_password, name, password)
    return _download(out, f"{_stem(file.filename)}_protected.pdf", "application/pdf")


@app.post("/api/unlock")
def unlock(file: UploadFile, password: Annotated[str, Form()] = "") -> Response:
    name = file.filename or "document.pdf"
    return _download(core.unlock(file.file.read(), name, password), f"{_stem(file.filename)}_unlocked.pdf", "application/pdf")


@app.post("/api/split")
def split(
    file: UploadFile,
    mode: Annotated[Literal["ranges", "each", "extract"], Form()],
    ranges: Annotated[str, Form()] = "",
    password: Annotated[str, Form()] = "",
) -> Response:
    """Split one PDF.

    - ranges: one file per range in `ranges`
    - each: one file per page (`ranges` is ignored)
    - extract: all pages in `ranges` combined into a single file

    A single output comes back as a PDF; several come back as a zip.
    """
    data = file.file.read()
    name = file.filename or "document.pdf"
    stem = _stem(file.filename)
    total = core.page_count(data, name, password)

    if mode == "each":
        page_ranges = [(p, p) for p in range(1, total + 1)]
    else:
        page_ranges = core.parse_ranges(ranges, total)

    if mode == "extract":
        return _download(core.extract(data, page_ranges, name, password), f"{stem}_extract.pdf", "application/pdf")

    parts = core.split(data, page_ranges, name, password)
    names = [f"{stem}_{_label(r)}.pdf" for r in page_ranges]
    if len(parts) == 1:
        return _download(parts[0], names[0], "application/pdf")
    return _download(_zip(list(zip(names, parts))), f"{stem}_split.zip", "application/zip")


@app.post("/api/organize")
def organize(file: UploadFile, pages: Annotated[str, Form()], password: Annotated[str, Form()] = "", layout: Annotated[str, Form()] = "") -> Response:
    """Reorder, rotate and drop pages of one PDF.

    `pages` lists the pages to keep, in order, each with an optional clockwise
    rotation, e.g. "3:90, 1, 2:180". Pages not listed are dropped.
    """
    data = file.file.read()
    name = file.filename or "document.pdf"
    ops = core.parse_page_ops(pages, core.page_count(data, name, password))
    options = core.parse_page_layout(layout, len(ops))
    return _download(core.organize(data, ops, name, password, layout=options), f"{_stem(file.filename)}_organized.pdf", "application/pdf")


@app.post("/api/edit")
def edit(
    file: UploadFile,
    edits: Annotated[str, Form()],
    images: Annotated[list[UploadFile] | None, File()] = None,
    sources: Annotated[list[UploadFile] | None, File()] = None,
    source_passwords: Annotated[str, Form()] = "",
    password: Annotated[str, Form()] = "",
) -> Response:
    """Draw overlays, or move/copy/delete regions of the original PDF.

    `edits` is a JSON list; see `core.parse_edits` for the fields. Positions
    are in points on the page as displayed, from its top-left corner. Image
    edits refer to `images` by index. Regions copied from other PDFs refer to
    `sources` by index; `source_passwords` is a JSON list with one password
    per source, empty for files that need none.
    """
    data = file.file.read()
    name = file.filename or "document.pdf"
    pictures = [(f.filename or f"Image {i + 1}", f.file.read()) for i, f in enumerate(images or [])]
    passwords = _password_list(source_passwords, len(sources or []))
    documents = [(f.filename or f"PDF {i + 1}", f.file.read(), passwords[i]) for i, f in enumerate(sources or [])]
    parsed = core.parse_edits(edits, core.page_count(data, name, password), len(pictures), len(documents))
    return _download(core.edit(data, parsed, pictures, name, password, sources=documents), f"{_stem(file.filename)}_edited.pdf", "application/pdf")


def _password_list(raw: str, count: int) -> list[str]:
    """One password per file from a JSON list, empty where none was given."""
    if not raw:
        return [""] * count
    try:
        parsed = json.loads(raw)
    except ValueError:
        parsed = None
    if not isinstance(parsed, list) or len(parsed) > count or not all(isinstance(p, str) for p in parsed):
        raise core.PdfToolError("Source passwords must be a JSON list with one password per source PDF.")
    return [*parsed, *[""] * (count - len(parsed))]


@app.post("/api/stamp")
def stamp(file: UploadFile, settings: Annotated[str, Form()], password: Annotated[str, Form()] = "", image: UploadFile | None = None) -> Response:
    """Add page numbers, a text watermark and/or an image watermark (`image`); the result is also the preview."""
    name = file.filename or "document.pdf"
    picture = image.file.read(core.MAX_WATERMARK_IMAGE_BYTES + 1) if image is not None else None
    out = core.stamp(file.file.read(), settings, name, password, picture, _upload_name(image, "image") if image is not None else "image")
    return _download(out, f"{_stem(file.filename)}_stamped.pdf", "application/pdf")


@app.post("/api/impose")
def impose(file: UploadFile, settings: Annotated[str, Form()], password: Annotated[str, Form()] = "") -> Response:
    """Several pages per sheet, or a booklet; see `imposition.parse` for `settings`."""
    layout = imposition.parse(settings)
    suffix = "booklet" if layout.mode == "booklet" else f"{layout.per_sheet}up"
    out = imposition.impose(file.file.read(), settings, file.filename or "document.pdf", password)
    return _download(out, f"{_stem(file.filename)}_{suffix}.pdf", "application/pdf")


@app.get("/api/fonts")
def font_list() -> dict[str, object]:
    """The fonts text edits are set in when they go beyond the standard ones.

    `families` names each family's fonts in fallback order, served by
    `/api/fonts/{name}`; `coverage` lists the code points they have between
    them, as inclusive [first, last] ranges.
    """
    return {
        "families": {family: [f.name for f in fonts.chain(family)] for family in fonts.FAMILIES},
        "coverage": fonts.coverage(),
    }


@app.get("/api/fonts/{name}")
def font_file(name: str) -> Response:
    font = fonts.fonts().get(name)
    if font is None:
        return JSONResponse(status_code=404, content={"detail": f"No font called {name}."})
    return Response(font.path.read_bytes(), media_type="font/ttf", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/office/status")
def office_status() -> Response:
    return JSONResponse(office.status(), headers={"Cache-Control": "no-store"})


@app.post("/api/office")
async def office_to_pdf(request: Request, file: UploadFile, kind: Annotated[Literal["word", "excel", "powerpoint"], Form()]) -> Response:
    data = await file.read(office.MAX_SOURCE_BYTES + 1)
    filename = (file.filename or "document").replace("\\", "/").rsplit("/", 1)[-1]
    output = await office.convert(data, filename, kind, request.is_disconnected)
    # Upload names are labels only; conversion uses a fixed name in a private folder.
    name = "".join(char for char in _stem(filename) if char.isprintable()) or "document"
    return _download(output, f"{name}.pdf", "application/pdf")


def _upload_name(file: UploadFile, fallback: str) -> str:
    """The uploaded file's own name without any folders; it only labels results."""
    name = (file.filename or "").replace("\\", "/").rsplit("/", 1)[-1]
    return "".join(char for char in name if char.isprintable()) or fallback


async def _cancellable(request: Request, work, /, *args, **kwargs):
    """Run blocking work in a thread; stop it and return None if the browser stops waiting."""
    cancelled = threading.Event()
    task = asyncio.create_task(asyncio.to_thread(work, *args, cancelled=cancelled.is_set, **kwargs))
    try:
        while not task.done():
            if await request.is_disconnected():
                cancelled.set()
                try:
                    await task
                except Cancelled:
                    pass
                return None
            await asyncio.wait({task}, timeout=0.1)
        return await task
    finally:
        cancelled.set()
        if not task.done():
            task.add_done_callback(lambda done: None if done.cancelled() else done.exception())


@app.post("/api/tables")
async def find_tables(
    request: Request, file: UploadFile,
    pages: Annotated[str, Form()] = "",
    mode: Annotated[Literal["lines", "text"], Form()] = "lines",
    password: Annotated[str, Form()] = "",
) -> Response:
    """The tables on the chosen pages of a PDF as JSON text cells. See `tables.find` for the shape."""
    data = await file.read()
    result = await _cancellable(request, _tables().find, data, _upload_name(file, "document.pdf"), password, pages, mode)
    if result is None:
        return Response(status_code=499)
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@app.post("/api/spreadsheets/sheets")
def spreadsheet_sheets(file: UploadFile) -> Response:
    """The worksheets in an .xlsx or .xlsm workbook and the one it opens on."""
    from pdfer import spreadsheets

    data = file.file.read(spreadsheets.MAX_WORKBOOK_BYTES + 1)
    return JSONResponse(spreadsheets.sheets(data, _upload_name(file, "workbook.xlsx")), headers={"Cache-Control": "no-store"})


@app.post("/api/spreadsheets/view")
async def spreadsheet_view(
    request: Request, file: UploadFile,
    sheet: Annotated[int | None, Form(ge=0)] = None,
    delimiter: Annotated[Literal["auto", "comma", "semicolon", "tab"], Form()] = "auto",
) -> Response:
    """One worksheet of an .xlsx/.xlsm workbook (default: the one it opens on), or a .csv/.tsv file, as JSON cells.

    See `spreadsheets.view` for the shape. `delimiter` applies to CSV files only.
    """
    from pdfer import spreadsheets

    data = await file.read(max(spreadsheets.MAX_WORKBOOK_BYTES, spreadsheets.MAX_CSV_BYTES) + 1)
    result = await _cancellable(request, spreadsheets.view, data, _upload_name(file, "file"), sheet, delimiter)
    if result is None:
        return Response(status_code=499)
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@app.post("/api/spreadsheets/csv")
async def excel_to_csv(
    request: Request, file: UploadFile,
    sheet: Annotated[str, Form()] = "active",
    delimiter: Annotated[Literal["comma", "semicolon", "tab"], Form()] = "comma",
    bom: Annotated[bool, Form()] = True,
) -> Response:
    """One worksheet as CSV, or with `sheet=all` a ZIP with a CSV per worksheet that has data.

    `sheet` is `active`, `all` or a 0-based worksheet index. `X-Spreadsheet-Summary`
    is JSON with each sheet's `name`, `rows` and `columns`, and `uncalculated`:
    formulas saved without a result, which are empty in the CSV.
    """
    from pdfer import spreadsheets

    data = await file.read(spreadsheets.MAX_WORKBOOK_BYTES + 1)
    name = _upload_name(file, "workbook.xlsx")
    result = await _cancellable(request, spreadsheets.to_csv, data, name, sheet, delimiter, bom)
    if result is None:
        return Response(status_code=499)
    files, summary = result
    if len(files) == 1:
        res = _download(files[0][1], files[0][0], "text/csv")
    else:
        res = _download(_zip(files), f"{_stem(name)}_sheets.zip", "application/zip")
    res.headers["X-Spreadsheet-Summary"] = json.dumps(summary)
    return res


def _csv_settings(raw: str):
    if not raw:
        return None
    if len(raw) > 2_000_000:
        raise core.PdfToolError("Column type settings are too large. Convert fewer files at a time.")
    try:
        return json.loads(raw)
    except ValueError:
        raise core.PdfToolError("Column type settings must be valid JSON.") from None


async def _csv_uploads(files: list[UploadFile]):
    from pdfer import spreadsheets

    if len(files) > spreadsheets.MAX_CSV_FILES:
        raise core.PdfToolError(f"Choose at most {spreadsheets.MAX_CSV_FILES} CSV files at a time.")
    contents, total = [], 0
    for index, upload in enumerate(files):
        data = await upload.read(spreadsheets.MAX_CSV_BYTES - total + 1)
        total += len(data)
        if total > spreadsheets.MAX_CSV_BYTES:
            raise core.PdfToolError("CSV files must be 64 MB or smaller in total. Convert fewer files at a time.")
        contents.append((_upload_name(upload, f"File {index + 1}.csv"), data))
    return contents


@app.post("/api/spreadsheets/xlsx-preview")
async def csv_excel_preview(
    request: Request, files: Annotated[list[UploadFile], File()],
    delimiter: Annotated[Literal["auto", "comma", "semicolon", "tab"], Form()] = "auto",
    detect_types: Annotated[bool, Form()] = True,
    header: Annotated[bool, Form()] = True,
    column_types: Annotated[str, Form()] = "",
    start_columns: Annotated[str, Form()] = "",
) -> Response:
    from pdfer import spreadsheets

    contents = await _csv_uploads(files)
    result = await _cancellable(request, spreadsheets.preview_xlsx, contents, delimiter, detect_types, header,
                                _csv_settings(column_types), _csv_settings(start_columns))
    if result is None:
        return Response(status_code=499)
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@app.post("/api/spreadsheets/xlsx")
async def csv_to_excel(
    request: Request, files: Annotated[list[UploadFile], File()],
    delimiter: Annotated[Literal["auto", "comma", "semicolon", "tab"], Form()] = "auto",
    detect_types: Annotated[bool, Form()] = True,
    header: Annotated[bool, Form()] = True,
    column_types: Annotated[str, Form()] = "",
) -> Response:
    """A workbook with one worksheet per CSV file, in the order sent.

    `X-Spreadsheet-Summary` is JSON with each sheet's `name`, `source` file,
    `rows`, `columns`, the `delimiter` and text `encoding` used, and `removed`:
    control characters dropped because Excel cannot store them.
    """
    from pdfer import spreadsheets

    contents = await _csv_uploads(files)
    result = await _cancellable(request, spreadsheets.to_xlsx, contents, delimiter, detect_types, header,
                                column_types=_csv_settings(column_types))
    if result is None:
        return Response(status_code=499)
    workbook, summary = result
    name = f"{_stem(contents[0][0])}.xlsx" if len(contents) == 1 else "combined.xlsx"
    res = _download(workbook, name, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    res.headers["X-Spreadsheet-Summary"] = json.dumps(summary)
    return res


@app.post("/api/images")
def images(
    files: Annotated[list[UploadFile], File()],
    paper: Annotated[Literal["image", "a4", "letter"], Form()] = "image",
    orientation: Annotated[Literal["portrait", "landscape"], Form()] = "portrait",
    margin_mm: Annotated[float, Form()] = 10,
    fit: Annotated[Literal["contain", "cover", "stretch"], Form()] = "contain",
) -> Response:
    """One page per image, with optional paper size, margins and fitting."""
    contents = [(f.filename or f"Image {i + 1}", f.file.read()) for i, f in enumerate(files)]
    layout = core.ImagePdfLayout(paper, orientation, margin_mm, fit)
    return _download(core.images_to_pdf(contents, layout), "images.pdf", "application/pdf")


@app.post("/api/compress")
async def compress(
    request: Request, file: UploadFile, level: Annotated[core.CompressLevel, Form()],
    password: Annotated[str, Form()] = "",
    max_bytes: Annotated[int | None, Form(ge=core.MIN_PDF_TARGET, le=core.MAX_PDF_TARGET)] = None,
) -> Response:
    """Shrink one PDF.

    `light` only rewrites the file more compactly. `balanced` and `strong` also
    re-encode raster images as JPEG, downscaled to at most 1600 px or 1000 px.
    The response carries `X-Original-Size` and `X-Compressed-Size` headers in
    bytes; when nothing shrank the original file is returned unchanged.

    With `max_bytes`, try a bounded image-quality ladder, keeping the first
    result within the target or the smallest measured result if unreachable.
    Target headers describe the actual returned bytes; `level` remains the
    fallback when no target is supplied.
    """
    data = await file.read()
    cancelled = threading.Event()
    task = asyncio.create_task(asyncio.to_thread(
        core.compress, data, level, file.filename or "document.pdf", password,
        max_bytes=max_bytes, cancelled=cancelled.is_set,
    ))
    try:
        while not task.done():
            if await request.is_disconnected():
                cancelled.set()
                try:
                    await task
                except core.CompressionCancelled:
                    pass
                return Response(status_code=499)
            await asyncio.wait({task}, timeout=0.1)
        out = await task
    finally:
        cancelled.set()
        # If ASGI itself cancels the handler, consume the eventual worker
        # exception too. Native image encode/save finishes before it can stop.
        if not task.done():
            task.add_done_callback(lambda done: None if done.cancelled() else done.exception())
    res = _download(out, f"{_stem(file.filename)}_compressed.pdf", "application/pdf")
    res.headers["X-Original-Size"] = str(len(data))
    res.headers["X-Compressed-Size"] = str(len(out))
    if max_bytes is not None:
        res.headers["X-Target-Size"] = str(max_bytes)
        res.headers["X-Target-Met"] = str(len(out) <= max_bytes).lower()
    return res


@app.post("/api/photo")
def photo(
    file: UploadFile,
    crop: Annotated[str, Form()],
    width: Annotated[int, Form()],
    height: Annotated[int, Form()],
    dpi: Annotated[int, Form()] = 300,
    max_kb: Annotated[int | None, Form()] = None,
) -> Response:
    """Crop a picture to passport-photo size.

    `crop` is JSON with the centre, size and clockwise angle of the crop in
    pixels of the picture as a browser shows it; see `core.PhotoCrop`. The
    result is a JPEG of `width` × `height` pixels marked `dpi`, kept under
    `max_kb` when given.
    """
    name = file.filename or "photo.jpg"
    max_bytes = max_kb * 1024 if max_kb else None
    out = core.crop_photo(file.file.read(), core.parse_photo_crop(crop), (width, height), dpi, name, max_bytes)
    return _download(out, f"{_stem(file.filename)}_passport.jpg", "image/jpeg")


@app.post("/api/photo-sheet")
def photo_sheet(
    file: UploadFile,
    crop: Annotated[str, Form()],
    photo_width: Annotated[float, Form()],
    photo_height: Annotated[float, Form()],
    paper: Annotated[core.Paper, Form()] = "4x6",
) -> Response:
    """A printable sheet with as many copies of the cropped photo as fit.

    `photo_width` and `photo_height` are the printed size in millimetres and
    `paper` is `4x6`, `a4` or `letter`. The PDF has one page at 300 dpi with
    cut lines between the photos; the `X-Copies` header says how many are on it.
    """
    name = file.filename or "photo.jpg"
    out, copies = core.photo_sheet(
        file.file.read(), core.parse_photo_crop(crop), (photo_width, photo_height), paper, name
    )
    res = _download(out, f"{_stem(file.filename)}_passport_sheet.pdf", "application/pdf")
    res.headers["X-Copies"] = str(copies)
    return res


@app.post("/api/compress-images")
def compress_images(
    files: Annotated[list[UploadFile], File()],
    level: Annotated[core.CompressLevel, Form()],
    fmt: Annotated[core.ImageFormat, Form(alias="format")] = "keep",
    max_kb: Annotated[int | None, Form()] = None,
) -> Response:
    """Shrink one or more pictures.

    `level` is as for `/api/compress`; `format` is `keep`, `jpeg`, `png` or
    `webp`; `max_kb` keeps lowering quality, then size, until each file fits.
    One picture comes back as an image, several as a zip. `X-Original-Size`
    and `X-Compressed-Size` give the totals in bytes and `X-Results` a JSON
    list of `{"name", "before", "after"}` per picture, names percent-encoded.
    """
    max_bytes = max_kb * 1024 if max_kb else None
    results = [
        core.compress_image(f.filename or f"Image {i + 1}", f.file.read(), level, fmt, max_bytes)
        for i, f in enumerate(files)
    ]
    if len(results) == 1:
        only = results[0]
        res = _download(only.data, only.name, only.media_type)
    else:
        res = _download(_zip([(r.name, r.data) for r in results]), "images_compressed.zip", "application/zip")
    res.headers["X-Original-Size"] = str(sum(r.before for r in results))
    res.headers["X-Compressed-Size"] = str(sum(r.after for r in results))
    res.headers["X-Results"] = json.dumps(
        [{"name": quote(r.name), "before": r.before, "after": r.after} for r in results]
    )
    return res


@app.post("/api/photos/edit")
def photos_edit(files: Annotated[list[UploadFile], File()], edit: Annotated[str, Form()]) -> Response:
    """Resize, crop, turn, convert, adjust or strip the metadata of one or more photos.

    `edit` is JSON; see `photos.parse_photo_edit`. Every photo gets the same
    edit and is named `<stem>_<suffix>.<ext>` after the edit's `suffix`
    (`edited` unless given; `<stem>.<ext>` when empty). One photo comes back
    as an image, several as a zip. `X-Results` is a JSON list of `{"name",
    "before", "after", "width", "height"}` per photo in the order sent, with
    names percent-encoded and sizes in bytes.
    """
    parsed = photos.parse_photo_edit(edit)
    results = [photos.edit_photo(_upload_name(f, f"Image {i + 1}"), f.file.read(), parsed) for i, f in enumerate(files)]
    if len(results) == 1:
        only = results[0]
        res = _download(only.data, only.name, only.media_type)
    else:
        res = _download(_zip([(r.name, r.data) for r in results]), f"photos_{parsed.suffix or 'edited'}.zip", "application/zip")
    res.headers["X-Results"] = json.dumps(
        [{"name": quote(r.name), "before": r.before, "after": r.after, "width": r.width, "height": r.height} for r in results]
    )
    return res


@app.post("/api/photos/info")
def photos_info(file: UploadFile) -> Response:
    """What one photo is and records: format, size, camera, exposure, location and metadata present."""
    return JSONResponse(photos.read_photo_info(_upload_name(file, "photo"), file.file.read()), headers={"Cache-Control": "no-store"})


# Serve the built frontend when it exists, so `pdfer` alone runs the whole app.
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="pdfer", description="Local PDF tools in your browser.")
    parser.add_argument("--port", type=int, default=8000, help="port to listen on (default: 8000)")
    parser.add_argument("--no-browser", action="store_true", help="don't open the browser")
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args()
    url = f"http://127.0.0.1:{args.port}"
    if FRONTEND_DIST.is_dir() and not args.no_browser:
        # Give uvicorn a moment to bind before the browser knocks.
        timer = threading.Timer(1.0, webbrowser.open, [url])
        timer.daemon = True
        timer.start()
    uvicorn.run(app, host="127.0.0.1", port=args.port)
