"""Cryptographic PDF signatures with a certificate, made and checked on this computer.

Signing appends an incremental update with pyHanko, so the original bytes and
any earlier signatures stay intact. Nothing is fetched from the network: no
timestamps, revocation checks or certificate downloads. Checking reports
whether each signature matches its certificate and what changed after it;
whether the signer is who they claim is for a PDF reader's trust settings.
"""
import datetime as dt
import json
import logging
import tempfile
from io import BytesIO
from pathlib import Path

import pikepdf
from asn1crypto import x509 as asn1_x509
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID, ObjectIdentifier
from PIL import Image
from pyhanko import stamp
from pyhanko.pdf_utils import content
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils.misc import PdfError as HankoPdfError
from pyhanko.pdf_utils.reader import PdfFileReader
from pyhanko.sign import fields, signers
from pyhanko.sign.fields import MDPPerm, SigSeedSubFilter
from pyhanko.sign.validation import validate_pdf_signature
from pyhanko.sign.validation.status import ModificationLevel, SignatureCoverageLevel
from pyhanko_certvalidator import ValidationContext

from pdfer import core, signatures as signature_library

# Self-signed and untrusted certificates are expected here; don't log a traceback for each check.
logging.getLogger("pyhanko.sign.validation.generic_cms").setLevel(logging.ERROR)

MAX_CERTIFICATE_BYTES = 1024 * 1024
MAX_TEXT = 200
POSITIONS = ("bottom-right", "bottom-left", "top-right", "top-left")
STAMP_SIZE = (216.0, 64.0)
STAMP_MARGIN = 36.0
STAMP_PADDING = 4.0
VALIDITY_YEARS = (1, 2, 3, 5, 10)
MIN_PASSPHRASE = 8
# Adobe's "Authentic Documents" key purpose, which PDF readers look for on document-signing certificates.
ADOBE_DOCUMENT_SIGNING = ObjectIdentifier("1.2.840.113583.1.1.5")
_CHANGES = {
    ModificationLevel.NONE: "none",
    ModificationLevel.LTA_UPDATES: "none",
    ModificationLevel.FORM_FILLING: "form-filling",
    ModificationLevel.ANNOTATIONS: "annotations",
    ModificationLevel.OTHER: "other",
}


# --- Certificates -----------------------------------------------------------

def load_certificate(data: bytes, passphrase: str) -> signers.SimpleSigner:
    """A signer from a PKCS #12 (.p12/.pfx) file holding a private key and its certificate."""
    if len(data) > MAX_CERTIFICATE_BYTES:
        raise core.PdfToolError("Choose a certificate file of 1 MB or less.")
    try:
        signer = signers.SimpleSigner.load_pkcs12_data(data, other_certs=[], passphrase=passphrase.encode() if passphrase else None)
    except Exception:  # noqa: BLE001 - unreadable files and wrong passphrases fail in many library-specific ways
        signer = None
    if signer is None or signer.signing_cert is None:
        raise core.PdfToolError("The certificate password is incorrect, or the file isn't a .p12 or .pfx certificate with its private key.")
    return signer


def _names(name: asn1_x509.Name) -> dict:
    values = name.native
    return {"name": values.get("common_name") or name.human_friendly, "email": values.get("email_address"),
            "organization": values.get("organization_name")}


def describe_certificate(cert: asn1_x509.Certificate) -> dict:
    validity = cert["tbs_certificate"]["validity"]
    starts, ends = validity["not_before"].native, validity["not_after"].native
    now = dt.datetime.now(dt.UTC)
    usage = cert.key_usage_value.native if cert.key_usage_value is not None else None
    return {
        **_names(cert.subject),
        "issuer": _names(cert.issuer)["name"],
        "selfSigned": cert.self_signed in ("yes", "maybe"),
        "validFrom": starts.isoformat(), "validUntil": ends.isoformat(),
        "expired": now > ends, "notYetValid": now < starts,
        "canSign": usage is None or bool({"digital_signature", "non_repudiation"} & set(usage)),
    }


def certificate_info(data: bytes, passphrase: str) -> dict:
    return describe_certificate(load_certificate(data, passphrase).signing_cert)


def _usable(signer: signers.SimpleSigner) -> None:
    info = describe_certificate(signer.signing_cert)
    if info["expired"]:
        raise core.PdfToolError(f"This certificate expired on {info['validUntil'][:10]}. Signatures made with it are reported as invalid.")
    if info["notYetValid"]:
        raise core.PdfToolError(f"This certificate isn't valid until {info['validFrom'][:10]}.")
    if not info["canSign"]:
        raise core.PdfToolError("This certificate isn't allowed to make digital signatures.")


def create_certificate(name: str, email: str, organization: str, years: int, passphrase: str) -> bytes:
    """A new self-signed signing certificate and private key as a password-protected .p12 file."""
    name, email, organization = name.strip(), email.strip(), organization.strip()
    if not 1 <= len(name) <= 64:
        raise core.PdfToolError("Enter a name of 1–64 characters for the certificate.")
    if email and (len(email) > 128 or "@" not in email or any(char.isspace() for char in email)):
        raise core.PdfToolError("Enter a valid email address, or leave it empty.")
    if len(organization) > 64:
        raise core.PdfToolError("Use an organization name of at most 64 characters.")
    if years not in VALIDITY_YEARS:
        raise core.PdfToolError("Choose a validity of 1, 2, 3, 5 or 10 years.")
    if not MIN_PASSPHRASE <= len(passphrase) <= 128:
        raise core.PdfToolError(f"Use a certificate password of {MIN_PASSPHRASE}–128 characters.")
    attributes = [x509.NameAttribute(NameOID.COMMON_NAME, name)]
    if organization:
        attributes.append(x509.NameAttribute(NameOID.ORGANIZATION_NAME, organization))
    if email:
        attributes.append(x509.NameAttribute(NameOID.EMAIL_ADDRESS, email))
    subject = x509.Name(attributes)
    key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    now = dt.datetime.now(dt.UTC).replace(microsecond=0)
    builder = (x509.CertificateBuilder().subject_name(subject).issuer_name(subject).public_key(key.public_key())
               .serial_number(x509.random_serial_number())
               .not_valid_before(now - dt.timedelta(minutes=5)).not_valid_after(now + dt.timedelta(days=365 * years + years // 4))
               .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
               .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=True, key_encipherment=False, data_encipherment=False,
                                            key_agreement=False, key_cert_sign=False, crl_sign=False, encipher_only=False, decipher_only=False), critical=True)
               .add_extension(x509.ExtendedKeyUsage([ADOBE_DOCUMENT_SIGNING, ExtendedKeyUsageOID.EMAIL_PROTECTION]), critical=False)
               .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False))
    if email:
        builder = builder.add_extension(x509.SubjectAlternativeName([x509.RFC822Name(email)]), critical=False)
    certificate = builder.sign(key, hashes.SHA256())
    return pkcs12.serialize_key_and_certificates(name.encode(), key, certificate, None,
                                                 serialization.BestAvailableEncryption(passphrase.encode()))


# --- Signing ------------------------------------------------------------------

def _text(settings: dict, key: str) -> str:
    value = settings.get(key, "")
    if not isinstance(value, str) or len(value) > MAX_TEXT or any(not char.isprintable() for char in value):
        raise core.PdfToolError(f"{key.capitalize()} must be text of at most {MAX_TEXT} characters on one line.")
    return value.strip()


def parse_settings(spec: str) -> dict:
    try:
        value = json.loads(spec or "{}")
    except ValueError:
        raise core.PdfToolError("Signature settings must be valid JSON.") from None
    if not isinstance(value, dict):
        raise core.PdfToolError("Signature settings must be an object.")
    settings = {key: _text(value, key) for key in ("reason", "location", "contact")}
    certify = value.get("certify", False)
    if not isinstance(certify, bool):
        raise core.PdfToolError("Certify must be true or false.")
    settings["certify"] = certify
    visible = value.get("visible")
    if visible is not None:
        if not isinstance(visible, dict):
            raise core.PdfToolError("The visible signature settings must be an object.")
        page, position, image = visible.get("page"), visible.get("position", "bottom-right"), visible.get("image")
        if type(page) is not int or page < 1:
            raise core.PdfToolError("Choose the page for the visible signature.")
        if position not in POSITIONS:
            raise core.PdfToolError(f"Place the visible signature at one of: {', '.join(POSITIONS)}.")
        if image is not None and not isinstance(image, str):
            raise core.PdfToolError("Choose a saved signature image by its ID.")
        visible = {"page": page, "position": position, "image": image}
    settings["visible"] = visible
    return settings


def _stamp_lines(signer_name: str, settings: dict, when: dt.datetime) -> list[str]:
    lines = [f"Digitally signed by {signer_name}", f"Date: {when.strftime('%Y-%m-%d %H:%M %z')[:-2]}:{when.strftime('%z')[-2:]}"]
    if settings["reason"]:
        lines.append(f"Reason: {settings['reason']}")
    if settings["location"]:
        lines.append(f"Location: {settings['location']}")
    return lines


def _stamp_box(page: pikepdf.Page, position: str) -> tuple[tuple[float, float, float, float], float, float]:
    """The stamp's rectangle in the page's user space, and its displayed width and height."""
    frame, width, height = core._display_frame(page)
    margin = min(STAMP_MARGIN, width / 10, height / 10)
    scale = min(1.0, (width - 2 * margin) / STAMP_SIZE[0], (height - 2 * margin) / STAMP_SIZE[1])
    if scale <= 0.25:
        raise core.PdfToolError("This page is too small for a visible signature. Choose another page or sign without one.")
    w, h = STAMP_SIZE[0] * scale, STAMP_SIZE[1] * scale
    x = margin if position.endswith("left") else width - margin - w
    y = height - margin - h if position.startswith("top") else margin
    box = pikepdf.Matrix(*frame).transform(pikepdf.Rectangle(x, y, x + w, y + h))
    return (box.llx, box.lly, box.urx, box.ury), w, h


def _appearance(rotation: int, width: float, height: float, lines: list[str], image: bytes | None) -> bytes:
    """A one-page PDF of the stamp, drawn so it reads upright on a page with this /Rotate."""
    user = (height, width) if rotation in (90, 270) else (width, height)
    with pikepdf.new() as pdf:
        page = pdf.add_blank_page(page_size=user)
        if rotation:
            page.Rotate = rotation
        blank = core._save(pdf)
    pad = STAMP_PADDING * min(1.0, height / STAMP_SIZE[1])
    edits: list[core.Edit] = []
    text_left = pad
    if image is not None:
        with Image.open(BytesIO(image)) as picture:
            aspect = picture.width / picture.height
        box_w, box_h = width * 0.42, height - 2 * pad
        image_w, image_h = (box_w, box_w / aspect) if box_w / aspect <= box_h else (box_h * aspect, box_h)
        edits.append(core.ImageEdit(page=1, x=pad, y=(height - image_h) / 2, width=image_w, height=image_h, image=0))
        text_left = pad + box_w + pad
    available_w, available_h = width - text_left - pad, height - 2 * pad
    longest = max(len(line) for line in lines)
    # DejaVu Sans averages about 0.6 em per character; line height is 1.2 em.
    size = max(3.0, min(9.0, available_h / (len(lines) * core.TEXT_LINE_HEIGHT), available_w / (longest * 0.62)))
    top = (height - len(lines) * size * core.TEXT_LINE_HEIGHT) / 2
    edits.append(core.TextEdit(page=1, x=text_left, y=top, text="\n".join(lines), size=size, color=(0.1, 0.1, 0.15)))
    return core.edit(blank, edits, [("signature.png", image)] if image is not None else [])


def _field_names(pdf: pikepdf.Pdf) -> set[str]:
    try:
        return {field.fully_qualified_name for field in pdf.acroform.fields}
    except (pikepdf.PdfError, ValueError, TypeError):
        return set()


def _signed(pdf: pikepdf.Pdf) -> bool:
    try:
        return any(field.field_type == pikepdf.Name.Sig and field.value is not None and not isinstance(field.value, pikepdf.Name)
                   for field in pdf.acroform.fields)
    except (pikepdf.PdfError, ValueError, TypeError):
        return False


def sign(data: bytes, certificate: bytes, passphrase: str, spec: str, name: str = "document.pdf", password: str = "") -> bytes:
    settings = parse_settings(spec)
    signer = load_certificate(certificate, passphrase)
    _usable(signer)
    signer_name = _names(signer.signing_cert.subject)["name"]
    with core._open(data, name, password) as pdf:
        encrypted = pdf.is_encrypted
        existing = _field_names(pdf)
        already_signed = _signed(pdf)
        if settings["certify"] and already_signed:
            raise core.PdfToolError("A PDF that is already signed can't be certified. Sign it without certifying.")
        field = next(f"Signature{n}" for n in range(1, len(existing) + 2) if f"Signature{n}" not in existing)
        appearance = None
        if settings["visible"] is not None:
            visible = settings["visible"]
            if visible["page"] > len(pdf.pages):
                raise core.PdfToolError(f"Page {visible['page']} is outside pages 1-{len(pdf.pages)}.")
            target = pdf.pages[visible["page"] - 1]
            box, width, height = _stamp_box(target, visible["position"])
            image = None
            if visible["image"]:
                image = signature_library.read_signature(visible["image"])
                if image is None:
                    raise core.PdfToolError("That saved signature image was not found.")
            when = dt.datetime.now().astimezone()
            appearance = (box, _appearance(target.rotation, width, height, _stamp_lines(signer_name, settings, when), image))

    meta = signers.PdfSignatureMetadata(
        field_name=field, reason=settings["reason"] or None, location=settings["location"] or None,
        contact_info=settings["contact"] or None, md_algorithm="sha256", subfilter=SigSeedSubFilter.PADES,
        certify=settings["certify"], docmdp_permissions=MDPPerm.NO_CHANGES if settings["certify"] else MDPPerm.FILL_FORMS,
    )
    with tempfile.TemporaryDirectory(prefix="pdfer-sign-") as folder:
        if appearance is None:
            spec_field = fields.SigFieldSpec(field)
            style = None
        else:
            box, stamp_pdf = appearance
            path = Path(folder) / "stamp.pdf"
            path.write_bytes(stamp_pdf)
            spec_field = fields.SigFieldSpec(field, on_page=settings["visible"]["page"] - 1, box=box)
            style = stamp.StaticStampStyle(background=content.ImportedPdfPage(str(path)), border_width=0, background_opacity=1)
        sources = [data]
        if not already_signed:
            # A PDF without signatures can be rewritten first if pyHanko can't read it as it is.
            with core._open(data, name, password) as pdf:
                out = BytesIO()
                pdf.save(out, encryption=pdf.is_encrypted, fix_metadata_version=False)
                sources.append(out.getvalue())
        for attempt, source in enumerate(sources):
            try:
                writer = IncrementalPdfFileWriter(BytesIO(source), strict=False)
                if encrypted:
                    writer.encrypt(password)
                out = BytesIO()
                signers.PdfSigner(meta, signer=signer, stamp_style=style, new_field_spec=spec_field).sign_pdf(writer, output=out)
                return out.getvalue()
            except (HankoPdfError, ValueError, KeyError, TypeError) as error:
                if attempt == len(sources) - 1:
                    raise core.PdfToolError(f"{name} could not be signed: {error}") from None
    raise AssertionError("unreachable")


# --- Checking -----------------------------------------------------------------

def verify(data: bytes, name: str = "document.pdf", password: str = "") -> dict:
    """Each signature in the file, oldest first, and what it covers."""
    with core._open(data, name, password):
        pass  # Reports a wrong or missing password the same way as other tools.
    try:
        reader = PdfFileReader(BytesIO(data), strict=False)
        if reader.encrypted:
            reader.decrypt(password)
        embedded = list(reader.embedded_signatures)
    except (HankoPdfError, ValueError, KeyError, TypeError):
        raise core.PdfToolError(f"The signatures in {name} could not be read.") from None
    context = ValidationContext(allow_fetching=False, trust_roots=[])
    results = []
    for signature in embedded:
        dictionary = signature.sig_object
        entry = {
            "field": signature.field_name, "reason": _pdf_text(dictionary.get("/Reason")),
            "location": _pdf_text(dictionary.get("/Location")), "certified": signature.docmdp_level is not None,
        }
        try:
            status = validate_pdf_signature(signature, context)
            entry.update({
                **describe_certificate(status.signing_cert),
                "signedAt": status.signer_reported_dt.isoformat() if status.signer_reported_dt else None,
                "intact": bool(status.intact and status.valid),
                "wholeFile": status.coverage == SignatureCoverageLevel.ENTIRE_FILE,
                "changes": _CHANGES.get(status.modification_level, "other") if status.coverage != SignatureCoverageLevel.ENTIRE_FILE else "none",
                "allowed": status.docmdp_ok is not False,
                "trusted": bool(status.trusted),
                "error": None,
            })
        except Exception:  # noqa: BLE001 - a damaged signature can fail anywhere; report it and keep checking the rest
            entry.update({"intact": False, "error": "This signature could not be checked. It may be damaged or use an unsupported format."})
        results.append(entry)
    return {"signatures": results}


def _pdf_text(value: object) -> str | None:
    try:
        return str(value) if value is not None else None
    except Exception:  # noqa: BLE001 - damaged PDF strings can fail to convert in several ways
        return None
