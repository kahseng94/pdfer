import datetime as dt
import json
from functools import cache
from io import BytesIO

import pikepdf
import pypdfium2 as pdfium
import pytest
from conftest import make_pdf
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID
from fastapi.testclient import TestClient
from PIL import Image
from pyhanko.pdf_utils import generic
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter

from pdfer import certsign, core
from pdfer.api import app

PASS = "correct horse"


@cache
def certificate() -> bytes:
    return certsign.create_certificate("Jane Doe", "jane@example.com", "Acme", 1, PASS)


def page_pdf(rotate=0, password=None, pages=1) -> bytes:
    with pikepdf.new() as pdf:
        for _ in range(pages):
            page = pdf.add_blank_page(page_size=(612, 792))
            if rotate:
                page.Rotate = rotate
        out = BytesIO()
        pdf.save(out, encryption=pikepdf.Encryption(user=password, owner=password + "!", R=6) if password else False)
        return out.getvalue()


def sign(data, **settings):
    password = settings.pop("password", "")
    return certsign.sign(data, certificate(), PASS, json.dumps(settings), "doc.pdf", password)


def image_of(data, page=0, password=None):
    document = pdfium.PdfDocument(data, password=password)
    document.init_forms()  # Signature fields are widgets, which pdfium draws only with forms enabled.
    return document[page].render(scale=1, may_draw_forms=True).to_pil().convert("RGB")


def ink_box(data, page=0, password=None):
    """The bounding box of dark pixels on the rendered page, at 1 px per point."""
    return image_of(data, page, password).convert("L").point(lambda v: 255 if v < 160 else 0).getbbox()


def test_creates_a_self_signed_signing_certificate():
    info = certsign.certificate_info(certificate(), PASS)
    assert info["name"] == "Jane Doe" and info["email"] == "jane@example.com" and info["organization"] == "Acme"
    assert info["issuer"] == "Jane Doe" and info["selfSigned"] and info["canSign"]
    assert not info["expired"] and not info["notYetValid"]
    days = (dt.datetime.fromisoformat(info["validUntil"]) - dt.datetime.fromisoformat(info["validFrom"])).days
    assert 364 <= days <= 366
    key, cert, _ = pkcs12.load_key_and_certificates(certificate(), PASS.encode())
    assert key.key_size == 3072
    assert cert.extensions.get_extension_for_class(x509.KeyUsage).value.digital_signature
    with pytest.raises(core.PdfToolError, match="password is incorrect"):
        certsign.certificate_info(certificate(), "wrong password")
    with pytest.raises(core.PdfToolError, match="isn't a .p12"):
        certsign.certificate_info(b"not a certificate", PASS)


@pytest.mark.parametrize(("args", "message"), [
    (("", "", "", 1, PASS), "name of 1–64"), (("Jo", "not-an-email", "", 1, PASS), "valid email"),
    (("Jo", "", "", 4, PASS), "1, 2, 3, 5 or 10"), (("Jo", "", "", 1, "short"), "8–128"), (("Jo", "", "x" * 65, 1, PASS), "64 characters"),
])
def test_rejects_bad_certificate_requests(args, message):
    with pytest.raises(core.PdfToolError, match=message):
        certsign.create_certificate(*args)


def test_invisible_signature_is_reported_intact():
    signed = sign(page_pdf(), reason="Approved", location="Oslo")
    assert signed.startswith(page_pdf()[:8])
    [result] = certsign.verify(signed)["signatures"]
    assert result["field"] == "Signature1" and result["name"] == "Jane Doe" and result["email"] == "jane@example.com"
    assert result["reason"] == "Approved" and result["location"] == "Oslo"
    assert result["intact"] and result["wholeFile"] and result["changes"] == "none" and result["allowed"]
    assert not result["trusted"] and result["selfSigned"] and not result["certified"]
    assert result["signedAt"] and result["error"] is None
    assert ink_box(signed) is None


def test_visible_signature_is_drawn_in_the_chosen_corner():
    signed = sign(page_pdf(pages=2), visible={"page": 2, "position": "bottom-right"}, reason="Approved")
    assert ink_box(signed, 0) is None
    left, top, right, bottom = ink_box(signed, 1)
    assert left > 612 - 36 - 216 - 2 and right <= 612 - 36 + 1
    assert top >= 792 - 36 - 64 - 1 and bottom <= 792 - 36 + 1
    assert certsign.verify(signed)["signatures"][0]["intact"]
    top_left = ink_box(sign(page_pdf(), visible={"page": 1, "position": "top-left"}))
    assert top_left[0] >= 35 and top_left[1] >= 35 and top_left[2] <= 36 + 216 and top_left[3] <= 36 + 64


def test_visible_signature_reads_upright_on_a_rotated_page():
    signed = sign(page_pdf(rotate=90), visible={"page": 1, "position": "bottom-right"})
    left, top, right, bottom = ink_box(signed)
    # Displayed 792 wide by 612 tall: lines of text are much wider than the block is tall, at the bottom right.
    assert right - left > 2 * (bottom - top)
    assert left > 792 / 2 and top > 612 / 2


def test_visible_signature_can_show_a_saved_signature_image(monkeypatch):
    ink = Image.new("RGBA", (300, 100), (0, 0, 0, 0))
    ink.paste((0, 0, 200, 255), (0, 40, 300, 60))
    buffer = BytesIO()
    ink.save(buffer, "PNG")
    monkeypatch.setattr(certsign.signature_library, "read_signature", lambda identifier: buffer.getvalue() if identifier == "sig-1" else None)
    signed = sign(page_pdf(), visible={"page": 1, "position": "bottom-left", "image": "sig-1"})
    image = image_of(signed)
    blue = [(x, y) for x in range(36, 36 + 100) for y in range(792 - 100, 792 - 36) if image.getpixel((x, y))[2] > 150 and image.getpixel((x, y))[0] < 80]
    assert blue
    with pytest.raises(core.PdfToolError, match="not found"):
        sign(page_pdf(), visible={"page": 1, "image": "missing"})


def test_a_second_signature_keeps_the_first_valid_and_shows_what_changed():
    twice = sign(sign(page_pdf()))
    first, second = certsign.verify(twice)["signatures"]
    assert first["field"] == "Signature1" and second["field"] == "Signature2"
    assert first["intact"] and not first["wholeFile"] and first["changes"] == "form-filling"
    assert second["intact"] and second["wholeFile"]


def test_changes_after_signing_are_detected():
    signed = sign(page_pdf())
    with pikepdf.open(BytesIO(signed)) as pdf:
        pdf.pages[0].Contents = pdf.make_stream(b"0 0 1 rg 0 0 100 100 re f")
        rewritten = BytesIO()
        pdf.save(rewritten)
    [result] = certsign.verify(rewritten.getvalue())["signatures"]
    assert not result["intact"]
    # An incremental update that changes page content is "other" changes.
    writer = IncrementalPdfFileWriter(BytesIO(signed))
    page = writer.root["/Pages"]["/Kids"][0].get_object()
    stream = generic.StreamObject(stream_data=b"0 0 1 rg 0 0 100 100 re f")
    page["/Contents"] = writer.add_object(stream)
    writer.update_container(page)
    updated = BytesIO()
    writer.write(updated)
    [result] = certsign.verify(updated.getvalue())["signatures"]
    assert result["intact"] and not result["wholeFile"] and result["changes"] == "other"


def test_certified_documents_cannot_be_signed_again():
    certified = sign(page_pdf(), certify=True)
    [result] = certsign.verify(certified)["signatures"]
    assert result["certified"] and result["intact"]
    with pytest.raises(core.PdfToolError, match="can't be certified"):
        sign(sign(page_pdf()), certify=True)


def test_signs_password_protected_pdfs():
    signed = sign(page_pdf(password="pw"), password="pw", visible={"page": 1, "position": "top-right"})
    with pytest.raises(pikepdf.PasswordError):
        pikepdf.open(BytesIO(signed))
    [result] = certsign.verify(signed, "doc.pdf", "pw")["signatures"]
    assert result["intact"] and result["wholeFile"]
    assert ink_box(signed, password="pw") is not None
    with pytest.raises(core.PdfToolError, match="password-protected"):
        certsign.verify(signed)


def test_unusable_certificates_and_settings_are_refused():
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Old")])
    past = dt.datetime(2020, 1, 1, tzinfo=dt.UTC)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key()).serial_number(1)
            .not_valid_before(past).not_valid_after(past + dt.timedelta(days=30)).sign(key, hashes.SHA256()))
    expired = pkcs12.serialize_key_and_certificates(b"old", key, cert, None, serialization.BestAvailableEncryption(b"password"))
    with pytest.raises(core.PdfToolError, match="expired on 2020-01-31"):
        certsign.sign(page_pdf(), expired, "password", "{}")
    for settings, message in [({"reason": "x" * 201}, "at most 200"), ({"reason": "two\nlines"}, "one line"), ({"certify": "yes"}, "true or false"),
                              ({"visible": {"page": 0}}, "Choose the page"), ({"visible": {"page": 1, "position": "middle"}}, "one of")]:
        with pytest.raises(core.PdfToolError, match=message):
            sign(page_pdf(), **settings)
    with pytest.raises(core.PdfToolError, match="outside pages"):
        sign(page_pdf(), visible={"page": 3})


def test_unsigned_pdf_has_no_signatures():
    assert certsign.verify(make_pdf([100]))["signatures"] == []


def test_api_round_trip():
    client = TestClient(app, base_url="http://127.0.0.1")
    made = client.post("/api/certificates", data={"name": "Jane Doe", "email": "jane@example.com", "passphrase": PASS, "years": "2"})
    assert made.status_code == 200 and "Jane Doe.p12" in made.headers["content-disposition"]
    p12 = made.content
    info = client.post("/api/certificates/read", files={"certificate": ("jane.p12", p12)}, data={"passphrase": PASS}).json()
    assert info["name"] == "Jane Doe"
    upload = {"file": ("Contract.pdf", page_pdf(), "application/pdf"), "certificate": ("jane.p12", p12)}
    signed = client.post("/api/sign", files=upload, data={"passphrase": PASS, "settings": json.dumps({"reason": "Agreed"})})
    assert signed.status_code == 200 and "Contract_signed.pdf" in signed.headers["content-disposition"]
    checked = client.post("/api/sign/verify", files={"file": ("Contract_signed.pdf", signed.content, "application/pdf")}).json()
    assert checked["signatures"][0]["reason"] == "Agreed" and checked["signatures"][0]["intact"]
    wrong = client.post("/api/sign", files=upload, data={"passphrase": "nope"})
    assert wrong.status_code == 400 and "password is incorrect" in wrong.json()["detail"]
    remote = TestClient(app, base_url="http://example.com").post("/api/sign", files=upload, data={"passphrase": PASS})
    assert remote.status_code == 403
