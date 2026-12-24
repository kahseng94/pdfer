"""Verify packaged Office conversion and enumerate Tesseract languages in the exact release image."""
import asyncio
import json
import zipfile
from io import BytesIO

import pikepdf

from pdfer import ocr, office


def word_fixture():
    destination = BytesIO()
    with zipfile.ZipFile(destination, "w") as doc:
        doc.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        doc.writestr("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        doc.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>pdfer browser build</w:t></w:r></w:p><w:sectPr/></w:body></w:document>')
    return destination.getvalue()


async def connected():
    return False


async def verify():
    data = await office.convert(word_fixture(), "verify.docx", "word", connected)
    with pikepdf.open(BytesIO(data)) as result:
        if len(result.pages) != 1:
            raise RuntimeError("LibreOffice did not produce the expected sample page.")
    info = ocr.status()
    if not info["available"] or "eng" not in info["languages"]:
        raise RuntimeError(info.get("message") or "The included English OCR engine could not start.")
    return {"office": {"available": True, "message": None}, "ocr": info}


if __name__ == "__main__":
    print(json.dumps(asyncio.run(verify())))
