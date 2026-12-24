from fastapi.testclient import TestClient

from pdfer import signatures
from pdfer.api import app
from pdfer.core import SignatureImage


def test_only_confirmed_local_workspace_clear_erases_saved_images(tmp_path, monkeypatch):
    monkeypatch.setenv("PDFER_DATA_DIR", str(tmp_path))
    client = TestClient(app, base_url="http://127.0.0.1")
    signatures.save_signature("Sample", SignatureImage(data=b"hello", width=1, height=1))
    assert client.get("/api/workspace/signatures/usage").json() == {"count": 1, "bytes": 5}
    url = "/api/workspace/signatures"
    assert client.delete(url).status_code == 400
    headers = {"x-pdfer-confirm": "erase-local-data"}
    assert client.delete(url, headers={**headers, "origin": "https://outside.example"}).status_code == 403
    assert len(signatures.list_signatures()) == 1
    assert client.delete(url, headers=headers).status_code == 204
    assert client.get("/api/workspace/signatures/usage").json() == {"count": 0, "bytes": 0}
