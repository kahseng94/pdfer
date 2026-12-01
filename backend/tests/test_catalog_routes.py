import json

from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.catalog import routes
from pdfer.developer.model import Tool, area, table, upload


def test_available_catalog_is_separate_from_developer_tools(monkeypatch):
    demo = Tool("demo", "Sample", lambda args: table(["Field", "Value"], [["Text", args.text()], ["Path", args.file().name]]), [area(), upload()])
    monkeypatch.setattr(routes, "catalog", lambda: {"demo": ("Files", demo)})
    client = TestClient(app)
    items = client.get("/api/catalog/tools").json()
    assert [(row["id"], row["group"]) for row in items] == [("demo", "Files")]
    response = client.post("/api/catalog/demo", data={"values": json.dumps({"input": "example"})},
                           files={"files": ("folder/item.txt", b"sample", "text/plain")})
    assert response.json()["rows"] == [["Text", "example"], ["Path", "folder/item.txt"]]
    assert client.post("/api/catalog/absent").status_code == 404
    assert client.post("/api/developer/demo").status_code == 404
