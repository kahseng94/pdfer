import json

import pytest
from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.developer.packs.json_tools import GROUP, TOOLS

BY = {t.slug: t for t in TOOLS}
EXPECTED = [
    "json-studio",
    "json-formatter",
    "json-validator",
    "json-viewer",
    "json-schema",
    "json-diff",
    "json-minifier",
    "json-sort-keys",
    "json-flatten",
    "json-unflatten",
    "json-escape",
    "json-unescape",
    "json-path",
]


def run(slug, **values):
    tool = BY[slug]
    return tool.run(tool.inputs(values))


def test_catalog_group():
    catalog = TestClient(app).get("/api/developer/tools").json()
    assert sorted(t["id"] for t in catalog if t["group"] == GROUP) == sorted(EXPECTED)


def test_flat_paths_round_trip_and_query_filters():
    data = {"a.b": {"0": [None, {}, [], {"x[1]": True}]}, "": 2}
    flat = json.loads(run("json-flatten", input=json.dumps(data)))
    assert json.loads(run("json-unflatten", input=json.dumps(flat))) == data
    assert json.loads(
        run("json-path", input='{"items":[{"n":1},{"n":4}]}', path="$.items[?(@.n > 2)].n")
    ) == [4]
    assert run("json-diff", input='{"x":true}', other='{"x":1}')["rows"][0][1] == "Changed"
    assert run("json-diff", input='{"b":1,"a":2}', other='{"a":2,"b":1}')["rows"] == []
    schema = json.loads(run("json-schema", input='[{"a":1},{"b":true}]'))
    assert schema["items"]["required"] == []
    with pytest.raises(ValueError, match="line 2, column"):
        run("json-validator", input='{\n"x": }')
    with pytest.raises(ValueError):
        run("json-unflatten", input='{"x":1,"x.y":2}')
