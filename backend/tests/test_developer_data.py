import json

import pytest
from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.developer.packs.tabular import GROUP, TOOLS

BY = {t.slug: t for t in TOOLS}
EXPECTED = [
    "csv-to-sql",
    "json-to-sql",
    "sql-insert-generator",
    "sql-in-clause",
    "sql-formatter",
    "sql-minifier",
    "mock-json",
    "mock-csv",
    "mock-data-generator",
    "yaml-json",
    "yaml-formatter",
    "xml-formatter",
    "xml-validator",
]


def run(slug, **values):
    tool = BY[slug]
    return tool.run(tool.inputs(values))


def test_catalog_group():
    catalog = TestClient(app).get("/api/developer/tools").json()
    assert sorted(t["id"] for t in catalog if t["group"] == GROUP) == sorted(EXPECTED)


def test_sql_document_and_fixtures():
    data = run("csv-to-sql", input='key,value\n001,"O\'Brien, A"\n', dialect="PostgreSQL")
    assert "'001'" in data and "O''Brien, A" in data
    assert run("sql-in-clause", input='[null,true,"x"]', format="JSON array") == "IN (NULL, TRUE, 'x')"
    assert "'a   b'" in run("sql-minifier", input="select  'a   b' -- comment\n from x")
    for slug in ("mock-json", "mock-csv"):
        assert run(slug, count="5", seed="repeat") == run(slug, count="5", seed="repeat")
    assert json.loads(run("yaml-json", input="a:\n  - 1\n  - true", direction="YAML to JSON")) == {
        "a": [1, True]
    }
    with pytest.raises(ValueError):
        run("yaml-formatter", input="a: 1\na: 2")
    with pytest.raises(ValueError):
        run("xml-validator", input="<a><b></a>")
    assert "one <b>two</b> three" in run("xml-formatter", input="<p>one <b>two</b> three</p>")
