"""Find and remove content a PDF carries besides its pages: scripts, actions,
links, attachments, comments and metadata.

The output is a full rewrite, so earlier revisions kept by incremental saves
and objects nothing refers to any more are not carried over. Visible page
content and hidden text are untouched; that is what Redact is for.
"""
from collections.abc import Iterator
from io import BytesIO

import pikepdf

from pdfer import core
from pdfer.attachments import spec_filename

CATEGORIES = ("scripts", "external", "links", "attachments", "comments", "metadata")
_SCRIPT_ACTIONS = {"/JavaScript"}
_EXTERNAL_ACTIONS = {"/Launch", "/GoToR", "/GoToE", "/SubmitForm", "/ImportData"}
_WEB_ACTIONS = {"/URI"}
_NOT_COMMENTS = {"/Link", "/Widget", "/Popup", "/FileAttachment"}
_PRIVATE_KEYS = ("/PieceInfo", "/Thumb")
_MAX_DEPTH = 64
_MAX_CHAIN = 1000


def _name(value: object) -> str | None:
    return str(value) if isinstance(value, pikepdf.Name) else None


def _dicts(pdf: pikepdf.Pdf) -> Iterator[pikepdf.Dictionary | pikepdf.Stream]:
    """Every dictionary in the file: each indirect object and the ones nested directly inside it."""
    for obj in pdf.objects:
        yield from _nested(obj, 0)


def _nested(obj: object, depth: int) -> Iterator[pikepdf.Dictionary | pikepdf.Stream]:
    if depth > _MAX_DEPTH:
        return
    if isinstance(obj, (pikepdf.Dictionary, pikepdf.Stream)):
        yield obj
        children = [obj.get(key) for key in list(obj.keys())]
    elif isinstance(obj, pikepdf.Array):
        children = list(obj)
    else:
        return
    for child in children:
        if isinstance(child, (pikepdf.Dictionary, pikepdf.Stream, pikepdf.Array)) and not child.is_indirect:
            yield from _nested(child, depth + 1)


def _action_kinds(action: object) -> set[str]:
    """The categories of an action and the actions chained after it with /Next."""
    kinds: set[str] = set()
    pending, seen, visited = [action], set(), 0
    while pending and visited < _MAX_CHAIN:
        current = pending.pop()
        visited += 1
        if not isinstance(current, pikepdf.Dictionary):
            continue
        if current.is_indirect:
            if current.objgen in seen:
                continue
            seen.add(current.objgen)
        kind = _name(current.get("/S"))
        if kind in _SCRIPT_ACTIONS or (kind == "/Rendition" and "/JS" in current):
            kinds.add("scripts")
        elif kind in _EXTERNAL_ACTIONS:
            kinds.add("external")
        elif kind in _WEB_ACTIONS:
            kinds.add("links")
        following = current.get("/Next")
        if isinstance(following, pikepdf.Array):
            pending.extend(following)
        elif following is not None:
            pending.append(following)
    return kinds


def _name_tree_count(tree: object, depth: int = 0) -> int:
    if not isinstance(tree, pikepdf.Dictionary) or depth > _MAX_DEPTH:
        return 0
    names = tree.get("/Names")
    count = len(names) // 2 if isinstance(names, pikepdf.Array) else 0
    kids = tree.get("/Kids")
    if isinstance(kids, pikepdf.Array):
        count += sum(_name_tree_count(kid, depth + 1) for kid in kids)
    return count


def _annotations(page: pikepdf.Page) -> list:
    annots = page.obj.get("/Annots")
    return [a for a in annots if isinstance(a, pikepdf.Dictionary)] if isinstance(annots, pikepdf.Array) else []


def scan(pdf: pikepdf.Pdf) -> dict:
    """How many of each kind of removable content the PDF holds, and the names of its attachments."""
    counts = dict.fromkeys(CATEGORIES, 0)
    root = pdf.Root
    names = root.get("/Names")
    if isinstance(names, pikepdf.Dictionary):
        counts["scripts"] += _name_tree_count(names.get("/JavaScript"))
        counts["metadata"] += sum(1 for key in ("/IDS", "/URLS") if key in names)
    form = root.get("/AcroForm")
    if isinstance(form, pikepdf.Dictionary) and "/XFA" in form:
        counts["scripts"] += 1
    attachments = [spec_filename(spec.obj) for spec in pdf.attachments.values()]
    for page in pdf.pages:
        for annot in _annotations(page):
            subtype = _name(annot.get("/Subtype"))
            if subtype == "/FileAttachment":
                attachments.append(spec_filename(annot.get("/FS")))
            elif subtype not in _NOT_COMMENTS:
                counts["comments"] += 1
    counts["attachments"] = len(attachments)
    for item in _dicts(pdf):
        aa = item.get("/AA")
        if isinstance(aa, pikepdf.Dictionary):
            counts["scripts"] += len(aa.keys())
        for key in ("/A", "/OpenAction"):
            if key in item:
                for kind in _action_kinds(item.get(key)):
                    counts[kind] += 1
        counts["metadata"] += sum(1 for key in ("/Metadata", *_PRIVATE_KEYS) if key in item)
    if "/SpiderInfo" in root:
        counts["metadata"] += 1
    info = pdf.trailer.get("/Info")
    if isinstance(info, pikepdf.Dictionary) and len(info.keys()):
        counts["metadata"] += 1
    return {"counts": counts, "attachments": attachments}


def inspect(data: bytes, name: str = "document.pdf", password: str = "") -> dict:
    with core._open(data, name, password) as pdf:
        return scan(pdf)


def _same(a: object, b: object) -> bool:
    return isinstance(a, pikepdf.Object) and isinstance(b, pikepdf.Object) and a.is_indirect and b.is_indirect and a.objgen == b.objgen


def _clean(pdf: pikepdf.Pdf, remove: frozenset[str]) -> None:
    root = pdf.Root
    names = root.get("/Names")
    if isinstance(names, pikepdf.Dictionary):
        for category, keys in (("scripts", ("/JavaScript",)), ("attachments", ("/EmbeddedFiles",)), ("metadata", ("/IDS", "/URLS"))):
            if category in remove:
                for key in keys:
                    if key in names:
                        del names[key]
    form = root.get("/AcroForm")
    if "scripts" in remove and isinstance(form, pikepdf.Dictionary) and "/XFA" in form:
        del form["/XFA"]

    for page in pdf.pages:
        annots = _annotations(page)
        dropped = []
        for annot in annots:
            subtype = _name(annot.get("/Subtype"))
            if ((subtype == "/FileAttachment" and "attachments" in remove)
                    or (subtype not in _NOT_COMMENTS and "comments" in remove)
                    or (subtype == "/Link" and "links" in remove and "links" in _action_kinds(annot.get("/A")))):
                dropped.append(annot)
        if dropped:
            popups = [annot.get("/Popup") for annot in dropped]
            kept = [annot for annot in annots
                    if not any(annot is d or _same(annot, d) for d in dropped)
                    and not (_name(annot.get("/Subtype")) == "/Popup" and (any(_same(annot, p) for p in popups) or any(_same(annot.get("/Parent"), d) for d in dropped)))]
            page.obj.Annots = pikepdf.Array(kept)

    actions = remove & {"scripts", "external", "links"}
    for item in list(_dicts(pdf)):
        if "scripts" in remove and "/AA" in item:
            del item["/AA"]
        for key in ("/A", "/OpenAction"):
            if actions and key in item and _action_kinds(item.get(key)) & actions:
                del item[key]
        if "attachments" in remove and "/AF" in item:
            del item["/AF"]
        if "metadata" in remove:
            for key in ("/Metadata", *_PRIVATE_KEYS):
                if key in item:
                    del item[key]
    if "metadata" in remove:
        if "/SpiderInfo" in root:
            del root["/SpiderInfo"]
        if "/Info" in pdf.trailer:
            del pdf.docinfo


def parse_remove(raw: list[str]) -> frozenset[str]:
    unknown = [item for item in raw if item not in CATEGORIES]
    if unknown:
        raise core.PdfToolError(f"Choose what to remove from: {', '.join(CATEGORIES)}.")
    if not raw:
        raise core.PdfToolError("Choose at least one kind of content to remove.")
    return frozenset(raw)


def sanitize(data: bytes, remove: frozenset[str], name: str = "document.pdf", password: str = "") -> tuple[bytes, dict]:
    """A cleaned copy, and the counts of each kind of content before and after."""
    with core._open(data, name, password) as pdf:
        before = scan(pdf)["counts"]
        _clean(pdf, remove)
        out = BytesIO()
        # Keep the original encryption, passwords and permissions. A full
        # rewrite drops earlier revisions and anything no longer referenced.
        pdf.save(out, encryption=pdf.is_encrypted, fix_metadata_version=False)
        output = out.getvalue()
    with core._open(output, name, password) as cleaned:
        after = scan(cleaned)["counts"]
    return output, {"before": before, "after": after}
