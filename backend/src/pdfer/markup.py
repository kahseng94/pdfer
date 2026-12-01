"""Write viewer-editable markup in the coordinate system used by PDF.js previews."""
import json
from uuid import uuid4

import pikepdf

from pdfer import core


def annotate(data: bytes, name: str, password: str, spec: str) -> bytes:
    try:
        marks = json.loads(spec)
    except ValueError:
        raise core.PdfToolError("Provide valid annotation settings.") from None
    if not isinstance(marks, list) or not 1 <= len(marks) <= 2000:
        raise core.PdfToolError("Add between 1 and 2000 annotations.")
    with core._open(data, name, password) as pdf:
        for index, mark in enumerate(marks, 1):
            f = core._Fields(mark, f"Annotation {index}")
            page = pdf.pages[f.page(len(pdf.pages)) - 1]
            frame, width, height = core._display_frame(page)
            unit = core._region_unit(page)
            x, top = f.num("x", 0) / unit, f.num("y", 0) / unit
            w, h = f.length("width") / unit, f.length("height") / unit
            if x + w > width + 0.001 or top + h > height + 0.001:
                raise core.PdfToolError(f"Annotation {index} must fit within its page.")
            kind, message = mark.get("kind"), mark.get("message", "")
            if kind not in ("Underline", "Comment") or not isinstance(message, str) or len(message) > 4000:
                raise core.PdfToolError("Choose Underline or Comment and limit comments to 4000 characters.")
            if kind == "Comment" and not message.strip():
                raise core.PdfToolError("Enter a comment for the selected region.")
            transform = pikepdf.Matrix(*frame).transform
            points = [transform(p) for p in ((x, height - top), (x + w, height - top),
                                              (x, height - top - h), (x + w, height - top - h))]
            x0, y0 = min(p[0] for p in points), min(p[1] for p in points)
            x1, y1 = max(p[0] for p in points), max(p[1] for p in points)
            note = pikepdf.Dictionary(Type=pikepdf.Name.Annot, Subtype=pikepdf.Name.Text if kind == "Comment" else pikepdf.Name.Underline,
                                      Rect=[x0, y0, x1, y1], P=page.obj, F=4, Contents=message, NM=str(uuid4()))
            aw, ah = x1 - x0, y1 - y0
            if kind == "Underline":
                note.QuadPoints = [v for p in points for v in p]
                note.C = [0.72, 0.1, 0.18]
                start, end = transform((x, height - top - h + min(h / 2, 0.6 / unit))), transform((x + w, height - top - h + min(h / 2, 0.6 / unit)))
                stream = f"0.72 0.1 0.18 RG {min(h, 1.2/unit):.6f} w {start[0]-x0:.6f} {start[1]-y0:.6f} m {end[0]-x0:.6f} {end[1]-y0:.6f} l S"
            else:
                note.Name = pikepdf.Name.Comment
                note.C = [1, 0.82, 0.23]
                stream = f"1 0.82 0.23 rg 0 0 {aw:.6f} {ah:.6f} re f 0.25 0.2 0.1 RG {aw/24:.6f} w {aw*.2:.6f} {ah*.65:.6f} m {aw*.8:.6f} {ah*.65:.6f} l S {aw*.2:.6f} {ah*.4:.6f} m {aw*.6:.6f} {ah*.4:.6f} l S"
            normal = pdf.make_stream(stream.encode("ascii"), Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Form,
                                     BBox=[0, 0, aw, ah], Resources=pikepdf.Dictionary())
            note.AP = pikepdf.Dictionary(N=normal)
            if "/Annots" not in page.obj:
                page.Annots = pikepdf.Array()
            page.Annots.append(pdf.make_indirect(note))
        return core._save(pdf, password if pdf.is_encrypted else "", min_version="1.4")
