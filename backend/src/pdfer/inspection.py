"""Read PDF resource dictionaries and original embedded images without rendering pages."""

from collections import Counter
from io import BytesIO
from zipfile import ZipFile

import pikepdf
from PIL import Image

from pdfer import attachments, core


def _streams(value):
    values = value if isinstance(value, pikepdf.Array) else [value]
    return [item for item in values if isinstance(item, pikepdf.Stream)]


def _length(stream: pikepdf.Stream) -> int:
    length = stream.get("/Length", 0)
    return max(0, length) if isinstance(length, int) else 0


def _resources(scope, name):
    return (scope.resources.get_dict(name) if scope.resources is not None else None) or {}


def _space(value, resources):
    """Resolve named resource aliases and retain the family of compound spaces."""
    names = set()
    while isinstance(value, pikepdf.Name) and str(value) in resources and str(value) not in names:
        names.add(str(value))
        value = resources[str(value)]
    return value


def _color_name(space):
    if isinstance(space, pikepdf.Array) and len(space):
        family = str(space[0]).lstrip("/")
        if family == "ICCBased" and len(space) > 1 and isinstance(space[1], pikepdf.Stream):
            components = space[1].get("/N")
            return f"ICCBased ({components} channels)" if isinstance(components, int) else family
        return family
    return str(space).lstrip("/") if isinstance(space, pikepdf.Name) else "Unspecified"


def _images(scopes):
    """Scopes include nested forms and appearances. Share an ordinary image once."""
    seen = set()
    for scope in scopes:
        page = scope.page.index + 1
        spaces = _resources(scope, "/ColorSpace")
        for _, obj in sorted(_resources(scope, "/XObject").items()):
            if not isinstance(obj, pikepdf.Stream) or obj.get("/Subtype") != pikepdf.Name.Image or obj.objgen in seen:
                continue
            seen.add(obj.objgen)
            space = _space(obj.get("/ColorSpace"), spaces)
            yield f"obj-{obj.objgen[0]}-{obj.objgen[1]}", page, pikepdf.PdfImage(obj), space
        for index, instruction in enumerate(pikepdf.parse_content_stream(scope.content, operators="BI ID EI")):
            if isinstance(instruction, pikepdf.ContentStreamInlineImage):
                image = instruction.iimage
                key = ("inline", scope.content.objgen, index)
                if key not in seen:
                    seen.add(key)
                    yield f"inline-{scope.content.objgen[0]}-{scope.content.objgen[1]}-{index}", page, image, _space(image.obj.get("/ColorSpace"), spaces)


def _font(font, name, font_streams):
    descendants = font.get("/DescendantFonts")
    faces = list(descendants) if isinstance(descendants, pikepdf.Array) and len(descendants) else [font]
    embedded = []
    for face in faces:
        if not isinstance(face, pikepdf.Dictionary):
            embedded.append(False)
            continue
        descriptor = face.get_dict("/FontDescriptor")
        programs = [stream for key in ("/FontFile", "/FontFile2", "/FontFile3")
                    for stream in _streams(descriptor.get(key) if descriptor is not None else None)]
        font_streams.update(stream.objgen for stream in programs)
        embedded.append(bool(programs) or face.get("/Subtype") == pikepdf.Name.Type3 and bool(face.get("/CharProcs")))
    return {
        "name": str(font.get("/BaseFont", name)).lstrip("/"),
        "type": str(font.get("/Subtype", "Unknown")).lstrip("/"),
        "embedded": all(embedded),
    }


def _dimensions(page, number):
    unit = core._region_unit(page)
    _, width, height = core._display_frame(page)
    width, height = width * unit, height * unit
    papers = {"A3": (841.89, 1190.55), "A4": (595.28, 841.89), "A5": (419.53, 595.28),
              "Letter": (612, 792), "Legal": (612, 1008), "Tabloid": (792, 1224)}
    short, long = sorted((width, height))
    paper = next((name for name, (w, h) in papers.items() if abs(short - w) <= 2 and abs(long - h) <= 2), "Custom")
    boxes = {key: [float(value) for value in getattr(page, key.lower())] for key in ("MediaBox", "CropBox", "TrimBox", "BleedBox", "ArtBox")}
    defaults = {key: ("MediaBox" if key == "CropBox" else "CropBox") for key in ("CropBox", "TrimBox", "BleedBox", "ArtBox") if f"/{key}" not in page.obj}
    # CropBox can be inherited from the page tree, unlike TrimBox, BleedBox and ArtBox.
    if "CropBox" in defaults:
        parent, seen = page.obj.get("/Parent"), set()
        while isinstance(parent, pikepdf.Dictionary) and parent.objgen not in seen:
            seen.add(parent.objgen)
            if "/CropBox" in parent:
                del defaults["CropBox"]
                break
            parent = parent.get("/Parent")
    return {"page": number, "width": width, "height": height, "paper": paper, "rotation": page.rotation, "unit": unit, "boxDefaults": defaults,
            "orientation": "Square" if abs(width - height) < 0.01 else "Landscape" if width > height else "Portrait", "boxes": boxes}


def _inspect(pdf: pikepdf.Pdf, file_size: int) -> dict:
    fonts, page_streams, font_streams = {}, set(), set()
    streams = [obj for obj in pdf.objects if isinstance(obj, pikepdf.Stream)]
    lengths = {obj.objgen: _length(obj) for obj in streams}
    font_programs = {}
    annotations, color_spaces, declared_spaces = Counter(), Counter(), set()
    page_sizes = []
    for index, page in enumerate(pdf.pages, 1):
        content_ids = {stream.objgen for stream in _streams(page.get("/Contents"))}
        page_streams.update(content_ids)
        referenced = content_ids.copy()
        for scope in page.content_scopes():
            if isinstance(scope.content, pikepdf.Stream):
                referenced.add(scope.content.objgen)
            for name, font in _resources(scope, "/Font").items():
                if not isinstance(font, pikepdf.Dictionary):
                    continue
                key = font.objgen if font.is_indirect else (scope.content.objgen, name)
                if key not in fonts:
                    programs = set()
                    fonts[key] = {**_font(font, name, programs), "page": index}
                    font_programs[key] = programs
                    font_streams.update(programs)
                referenced.update(font_programs[key])
            for _, obj in _resources(scope, "/XObject").items():
                if isinstance(obj, pikepdf.Stream) and obj.get("/Subtype") == pikepdf.Name.Image:
                    referenced.add(obj.objgen)
                    for mask in (obj.get("/SMask"), obj.get("/Mask")):
                        if isinstance(mask, pikepdf.Stream):
                            referenced.add(mask.objgen)
            for _, space in _resources(scope, "/ColorSpace").items():
                declared_spaces.add(_color_name(space))
        page_sizes.append({"page": index, "bytes": sum(lengths.get(key, 0) for key in content_ids),
                           "withResources": sum(lengths.get(key, 0) for key in referenced)})
        for item in page.get("/Annots", []):
            if isinstance(item, pikepdf.Dictionary):
                annotations[str(item.get("/Subtype", "/Unknown")).lstrip("/")] += 1

    images = []
    for key, page, image, space in _images(pdf.content_scopes()):
        color = "Stencil mask" if image.image_mask else _color_name(space)
        color_spaces[color] += 1
        images.append({"id": key, "page": page, "width": image.width, "height": image.height, "color": color})

    sizes = Counter()
    for obj in streams:
        if obj.objgen in page_streams:
            group = "Page content"
        elif obj.objgen in font_streams:
            group = "Font programs"
        elif obj.get("/Subtype") == pikepdf.Name.Image:
            group = "Embedded images"
        elif obj.get("/Subtype") == pikepdf.Name.Form:
            group = "Form and appearance streams"
        elif obj.get("/Type") == pikepdf.Name.EmbeddedFile:
            group = "Embedded files"
        elif obj.get("/Type") == pikepdf.Name.Metadata:
            group = "Metadata"
        else:
            group = "Other streams"
        sizes[group] += lengths[obj.objgen]
    sizes["Objects and file overhead"] = max(0, file_size - sum(sizes.values()))
    mark_info = pdf.Root.get_dict("/MarkInfo")
    header = pdf.pdf_version
    catalog_version = str(pdf.Root.get("/Version", "")).lstrip("/")
    return {
        "headerVersion": header, "catalogVersion": catalog_version or None,
        "encrypted": pdf.is_encrypted, "encryptionBits": pdf.encryption.bits if pdf.is_encrypted else None,
        "tagged": bool(mark_info is not None and mark_info.get("/Marked", False)),
        "structureTree": "/StructTreeRoot" in pdf.Root, "linearized": pdf.is_linearized,
        "fileSize": file_size, "sizes": dict(sizes.most_common()), "pages": page_sizes,
        "fonts": sorted(fonts.values(), key=lambda font: (font["name"], font["page"])),
        "images": images, "colors": dict(color_spaces.most_common()), "declaredColors": sorted(declared_spaces),
        "annotations": dict(annotations.most_common()), "attachments": attachments.inventory(pdf),
        "dimensions": [_dimensions(page, n) for n, page in enumerate(pdf.pages, 1)],
    }


def inspect(data: bytes, name: str, password: str = "") -> dict:
    with core._open(data, name, password) as pdf:
        try:
            return _inspect(pdf, len(data))
        except (pikepdf.PikepdfError, ValueError, TypeError, RuntimeError) as exc:
            raise core.PdfToolError(f"Could not inspect this PDF’s resources: {exc}") from exc


def extract_images(data: bytes, name: str, password: str = "", selected: str = "") -> tuple[str, bytes]:
    """Return one original image, or a ZIP of all unique original images."""
    archive = BytesIO()
    count = size = 0
    with core._open(data, name, password) as pdf, ZipFile(archive, "w") as bundle:
        try:
            for index, (key, page, image, space) in enumerate(_images(pdf.content_scopes()), 1):
                if selected and key != selected:
                    continue
                if image.width * image.height > 80_000_000:
                    raise core.PdfToolError(f"Image {index} on page {page} exceeds 80 megapixels.")
                if isinstance(image, pikepdf.PdfInlineImage):
                    # Decode inline samples directly, including icons smaller than a PDF page can be.
                    obj = pdf.make_stream(image.read_raw_bytes())
                    for prop, value in image.obj.items():
                        if prop != "/Length":
                            obj[prop] = value
                    obj.Subtype = pikepdf.Name.Image
                    if space is not None:
                        obj.ColorSpace = space
                    image = pikepdf.PdfImage(obj)
                elif isinstance(image.obj.get("/ColorSpace"), pikepdf.Name) and space is not None:
                    # The extraction copy must resolve a page-local color space by value.
                    image.obj.ColorSpace = space
                output = BytesIO()
                try:
                    ext = image.extract_to(stream=output)
                except (pikepdf.PikepdfError, ValueError, TypeError, OSError, RuntimeError, Image.DecompressionBombError) as exc:
                    raise core.PdfToolError(f"Could not extract image {index} on page {page}: {exc}") from exc
                filename = f"page-{page}-image-{index}{ext}"
                if selected:
                    return filename, output.getvalue()
                count += 1
                size += output.tell()
                if size > 512 * 1024 * 1024:
                    raise core.PdfToolError("The image archive exceeds 512 MiB. Save images individually.")
                bundle.writestr(filename, output.getvalue())
        except core.PdfToolError:
            raise
        except (pikepdf.PikepdfError, TypeError, ValueError, RuntimeError) as exc:
            raise core.PdfToolError(f"Could not read embedded images: {exc}") from exc
    if not count:
        raise core.PdfToolError("The selected image was not found." if selected else "This PDF contains no embedded images.")
    return "images.zip", archive.getvalue()
