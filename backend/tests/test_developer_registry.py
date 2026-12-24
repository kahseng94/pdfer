"""Every available pack is tested through the same route used by the desktop and browser."""

import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from pdfer.api import app
from pdfer.developer.routes import catalog


@pytest.fixture
def client():
    return TestClient(app)


@pytest.mark.parametrize("slug", sorted(catalog()))
def test_developer_entry_point(client, slug):
    _, tool = catalog()[slug]
    values, files = {}, []
    if slug == "jwt-generator":
        values["key"] = "sample-only-" * 4
    if slug == "jwt-decoder":
        import jwt

        values["input"] = jwt.encode({"sub": "sample"}, "sample-only-" * 4, algorithm="HS256")
    if any(f["kind"] in ("file", "files") for f in tool.fields):
        buf = io.BytesIO()
        Image.new("RGBA", (16, 12), (30, 80, 100, 255)).save(buf, "PNG")
        files = [("files", ("sample.png", buf.getvalue(), "image/png"))]
    response = client.post("/api/developer/" + slug, data={"values": json.dumps(values)}, files=files)
    if tool.run is None:
        assert response.status_code == 400
        assert "workspace" in response.json()["detail"]
        return
    assert response.status_code == 200, response.text[:250] if not response.is_success else ""
    assert response.headers["cache-control"] == "no-store"
    if "content-disposition" in response.headers:
        assert response.content
        if response.headers["content-type"] == "application/zip":
            with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
                assert archive.namelist() and archive.testzip() is None
    else:
        assert {"text", "rows", "tree", "image"}.intersection(response.json())


def test_unknown_tool_and_bad_form(client):
    assert client.post("/api/developer/no-such-tool").status_code == 404
    tool = next((t for _, t in catalog().values() if t.run), None)
    if tool is not None:
        assert client.post("/api/developer/" + tool.slug, data={"values": "[]"}).status_code == 400
