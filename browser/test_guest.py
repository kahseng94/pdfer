import io
import json
import struct

import pytest

# The guest speaks to Unix terminals and block devices, so there is nothing to test on Windows.
pytest.importorskip("fcntl")

from guest import HEADER_BYTES, run_job


def test_asgi_round_trip_and_reused_disks():
    source, target = io.BytesIO(), io.BytesIO()
    for request_id, path in enumerate(("/api/catalog/tools", "/api/developer/tools"), 1):
        header = json.dumps({"id": request_id, "path": path, "size": 0, "method": "GET", "headers": []}).encode()
        source.seek(0)
        source.write(struct.pack(">I", len(header)) + header)
        run_job(source, target, request_id, flush_input=False)
        target.seek(0)
        size = struct.unpack(">I", target.read(4))[0]
        result = json.loads(target.read(size))
        assert result["id"] == request_id and result["status"] == 200
        target.seek(HEADER_BYTES)
        assert json.loads(target.read(result["size"]))[0]["id"]


def test_binary_multipart_result_keeps_one_pdf_page():
    import pikepdf

    original = io.BytesIO()
    with pikepdf.Pdf.new() as pdf:
        pdf.add_blank_page()
        pdf.add_blank_page()
        pdf.save(original)
    boundary = b"pdfer-test-fixture"
    parts = [
        b'Content-Disposition: form-data; name="file"; filename="pages.pdf"\r\nContent-Type: application/pdf\r\n\r\n' + original.getvalue(),
        b'Content-Disposition: form-data; name="mode"\r\n\r\nextract',
        b'Content-Disposition: form-data; name="ranges"\r\n\r\n2',
    ]
    body = b"".join(b"--" + boundary + b"\r\n" + p + b"\r\n" for p in parts) + b"--" + boundary + b"--\r\n"
    source, target = io.BytesIO(), io.BytesIO()
    header = json.dumps({"id": 1, "method": "POST", "path": "/api/split", "size": len(body),
                         "headers": [["content-type", "multipart/form-data; boundary=" + boundary.decode()]]}).encode()
    source.write(struct.pack(">I", len(header)) + header)
    source.seek(HEADER_BYTES)
    source.write(body)
    run_job(source, target, 1, flush_input=False)
    target.seek(0)
    length = struct.unpack(">I", target.read(4))[0]
    head = json.loads(target.read(length))
    assert head["status"] == 200
    target.seek(HEADER_BYTES)
    with pikepdf.open(io.BytesIO(target.read(head["size"]))) as result:
        assert len(result.pages) == 1
