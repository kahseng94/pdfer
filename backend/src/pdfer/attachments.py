"""Files embedded in a PDF: list them, save them out, add new ones and remove old ones.

Attachments live either in the document's EmbeddedFiles name tree or in file
attachment comments on a page. IDs are positions (`doc:<n>` in name-tree order,
`page:<page>:<n>` in /Annots order), stable for the same file.
"""
import json
import mimetypes
from io import BytesIO
from pathlib import PurePosixPath

import pikepdf
from pikepdf.models.metadata import decode_pdf_date

from pdfer import core

MAX_FILE_BYTES = 100 * 1024 * 1024
MAX_ADDED_BYTES = 250 * 1024 * 1024
MAX_ADDED_FILES = 50
MAX_DESCRIPTION = 500
_NAME_KEYS = ("/UF", "/F", "/Unix", "/Mac", "/DOS")


def _text(value: object) -> str | None:
    if isinstance(value, pikepdf.String):
        return str(value)
    return None


def safe_name(raw: str | None, fallback: str = "attachment") -> str:
    """A file name without folders or control characters."""
    name = PurePosixPath((raw or "").replace("\\", "/")).name
    name = "".join(char for char in name if char.isprintable()).strip().strip(".")
    return name[:200] or fallback


def spec_filename(spec: object) -> str:
    if isinstance(spec, pikepdf.String):
        return safe_name(str(spec))
    if isinstance(spec, pikepdf.Dictionary):
        for key in _NAME_KEYS:
            name = _text(spec.get(key))
            if name:
                return safe_name(name)
    return "attachment"


def _stream(spec: object) -> pikepdf.Stream | None:
    if not isinstance(spec, pikepdf.Dictionary):
        return None
    embedded = spec.get("/EF")
    if not isinstance(embedded, pikepdf.Dictionary):
        return None
    for key in ("/UF", "/F"):
        stream = embedded.get(key)
        if isinstance(stream, pikepdf.Stream):
            return stream
    return None


def _date(value: object) -> str | None:
    text = _text(value)
    if not text:
        return None
    try:
        return decode_pdf_date(text).isoformat()
    except (ValueError, TypeError, OverflowError):
        return None


def _size(stream: pikepdf.Stream) -> int | None:
    params = stream.get("/Params")
    if isinstance(params, pikepdf.Dictionary):
        size = params.get("/Size")
        if isinstance(size, int) and size >= 0:
            return int(size)
    try:
        return len(stream.read_bytes())
    except pikepdf.PdfError:
        return None


def _entries(pdf: pikepdf.Pdf):
    """(id, file spec, page number or None, document name-tree key or None, annotation or None)."""
    for index, (key, spec) in enumerate(pdf.attachments.items()):
        yield f"doc:{index}", spec.obj, None, key, None
    for number, page in enumerate(pdf.pages, 1):
        annots = page.obj.get("/Annots")
        if not isinstance(annots, pikepdf.Array):
            continue
        for index, annot in enumerate(annots):
            if isinstance(annot, pikepdf.Dictionary) and annot.get("/Subtype") == pikepdf.Name.FileAttachment and "/FS" in annot:
                yield f"page:{number}:{index}", annot.FS, number, None, annot


def _describe(entry_id: str, spec, page: int | None, annot) -> dict:
    stream = _stream(spec)
    params = stream.get("/Params") if stream is not None else None
    params = params if isinstance(params, pikepdf.Dictionary) else {}
    subtype = stream.get("/Subtype") if stream is not None else None
    description = _text(spec.get("/Desc")) if isinstance(spec, pikepdf.Dictionary) else None
    if description is None and annot is not None:
        description = _text(annot.get("/Contents"))
    return {
        "id": entry_id, "name": spec_filename(spec), "description": description, "page": page,
        "size": _size(stream) if stream is not None else None, "readable": stream is not None,
        "mimeType": str(subtype)[1:].replace("#2F", "/") if isinstance(subtype, pikepdf.Name) else None,
        "created": _date(params.get("/CreationDate")), "modified": _date(params.get("/ModDate")),
    }


def inventory(pdf: pikepdf.Pdf) -> list[dict]:
    return [_describe(entry_id, spec, page, annot) for entry_id, spec, page, _, annot in _entries(pdf)]


def read(data: bytes, name: str = "document.pdf", password: str = "") -> dict:
    with core._open(data, name, password) as pdf:
        return {"attachments": inventory(pdf)}


def extract(data: bytes, ids: list[str] | None = None, name: str = "document.pdf", password: str = "") -> list[tuple[str, bytes]]:
    """The named attachments (all of them when `ids` is None) as (file name, contents)."""
    with core._open(data, name, password) as pdf:
        entries = {entry_id: spec for entry_id, spec, *_ in _entries(pdf)}
        wanted = list(entries) if ids is None else ids
        if not wanted:
            raise core.PdfToolError(f"{name} has no attachments.")
        files = []
        for entry_id in wanted:
            if entry_id not in entries:
                raise core.PdfToolError("That attachment is no longer in the PDF. Open the file again.")
            stream = _stream(entries[entry_id])
            if stream is None:
                raise core.PdfToolError(f"{spec_filename(entries[entry_id])} refers to a file outside the PDF, so it can't be saved.")
            try:
                files.append((spec_filename(entries[entry_id]), stream.read_bytes()))
            except pikepdf.PdfError:
                raise core.PdfToolError(f"{spec_filename(entries[entry_id])} is stored in a way that can't be read.") from None
        return files


def parse_ids(raw: str) -> list[str]:
    if not raw:
        return []
    try:
        value = json.loads(raw)
    except ValueError:
        raise core.PdfToolError("Attachment IDs must be a JSON list.") from None
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value) or len(value) > 10_000:
        raise core.PdfToolError("Attachment IDs must be a JSON list of strings.")
    return value


def parse_descriptions(raw: str, count: int) -> list[str]:
    if not raw:
        return [""] * count
    try:
        value = json.loads(raw)
    except ValueError:
        raise core.PdfToolError("Descriptions must be a JSON list.") from None
    if not isinstance(value, list) or len(value) != count or not all(isinstance(item, str) and len(item) <= MAX_DESCRIPTION for item in value):
        raise core.PdfToolError(f"Give one description of at most {MAX_DESCRIPTION} characters per added file.")
    return value


def _unique(name: str, used: set[str]) -> str:
    stem, suffix = PurePosixPath(name).stem, PurePosixPath(name).suffix
    candidate, copy = name, 1
    while candidate.casefold() in used:
        copy += 1
        candidate = f"{stem} ({copy}){suffix}"
    used.add(candidate.casefold())
    return candidate


def edit(data: bytes, remove: list[str], add: list[tuple[str, bytes, str]], name: str = "document.pdf", password: str = "") -> bytes:
    """Remove the attachments with these IDs, then attach `add` as (file name, contents, description)."""
    if not remove and not add:
        raise core.PdfToolError("Add or remove at least one attachment.")
    if len(add) > MAX_ADDED_FILES:
        raise core.PdfToolError(f"Attach at most {MAX_ADDED_FILES} files at a time.")
    if any(len(contents) > MAX_FILE_BYTES for _, contents, _ in add):
        raise core.PdfToolError("Each attached file must be 100 MB or smaller.")
    if sum(len(contents) for _, contents, _ in add) > MAX_ADDED_BYTES:
        raise core.PdfToolError("Attach at most 250 MB of files at a time.")
    with core._open(data, name, password) as pdf:
        entries = {entry_id: (key, page, annot) for entry_id, _, page, key, annot in _entries(pdf)}
        missing = [entry_id for entry_id in remove if entry_id not in entries]
        if missing:
            raise core.PdfToolError("That attachment is no longer in the PDF. Open the file again.")
        dropped: dict[int, set[int]] = {}
        for entry_id in dict.fromkeys(remove):
            key, page, _ = entries[entry_id]
            if key is not None:
                del pdf.attachments[key]
            else:
                dropped.setdefault(page, set()).add(int(entry_id.rsplit(":", 1)[1]))
        for page, indexes in dropped.items():
            annots = pdf.pages[page - 1].obj.Annots
            # The note window that belongs to a removed attachment comment goes with it.
            popups = {annots[i].Popup.objgen for i in indexes if isinstance(annots[i].get("/Popup"), pikepdf.Dictionary) and annots[i].Popup.is_indirect}
            pdf.pages[page - 1].obj.Annots = pikepdf.Array(
                [item for i, item in enumerate(annots) if i not in indexes and not (item.is_indirect and item.objgen in popups)])
        used = {key.casefold() for key in pdf.attachments}
        for filename, contents, description in add:
            filename = _unique(safe_name(filename), used)
            mime = mimetypes.guess_type(filename)[0] or "application/octet-stream"
            spec = pikepdf.AttachedFileSpec(pdf, contents, filename=filename, mime_type=mime, description=description.strip())
            pdf.attachments[filename] = spec
        out = BytesIO()
        # Keep the original encryption, passwords and permissions.
        pdf.save(out, encryption=pdf.is_encrypted, fix_metadata_version=False)
        return out.getvalue()
