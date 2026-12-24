import csv
import io
import json
from xml.etree import ElementTree as ET

import pytest
from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.catalog.packs.data import TOOLS

BY_ID = {t.slug: t for t in TOOLS}
XML = {"s": "http://www.w3.org/2000/svg"}


def run(slug, **parameters):
    tool = BY_ID[slug]
    return tool.run(tool.inputs(parameters))


def test_data_routes():
    client = TestClient(app)
    expect = {
        "csv-chart",
        "csv-split-column",
        "csv-merge-columns",
        "csv-to-json",
        "statistics-calculator",
        "standard-deviation",
        "percentile-calculator",
    }
    browser = {"csv-studio", "csv-cleaner", "csv-analyzer", "csv-missing", "csv-validator",
               "tsv-to-csv", "csv-to-tsv", "csv-delimiter-converter"}
    assert set(BY_ID) == expect
    assert {r["id"] for r in client.get("/api/catalog/tools").json() if r["group"] == "Data"} == expect | browser
    for slug in expect:
        assert client.post("/api/catalog/" + slug, data={"values": "{}"}).status_code == 200


def test_csv_upload_quotes_and_types():
    raw = 'key;message;flag\r\n001;"one; two\nthree";true\r\n9007199254740993;"";false\r\n'.encode("utf-16")
    client = TestClient(app)
    r = client.post(
        "/api/catalog/csv-to-json",
        files=[("files", ("data.csv", raw))],
        data={"values": json.dumps({"types": "Infer simple values", "output": "JSON file"})},
    )
    assert r.status_code == 200 and "data.json" in r.headers["content-disposition"]
    assert r.json() == [
        {"key": "001", "message": "one; two\nthree", "flag": True},
        {"key": "9007199254740993", "message": None, "flag": False},
    ]


def test_column_changes_are_lossless_and_unambiguous():
    raw = 'name,note\r\n"Jones|Ada","a,b"\r\nKai,"memo\ncontinued"\r\n'
    out = run("csv-split-column", input=raw, column="name", separator="|", names="Family,Given")
    assert list(csv.reader(io.StringIO(out.data.decode()))) == [
        ["Family", "Given", "note"],
        ["Jones", "Ada", "a,b"],
        ["Kai", "", "memo\ncontinued"],
    ]
    merged = run(
        "csv-merge-columns",
        input=out.data.decode(),
        columns="Given,Family",
        name="Person",
        separator=" ",
        originals="Replace",
        blanks="Skip empty cells",
    )
    assert list(csv.reader(io.StringIO(merged.data.decode()))) == [
        ["Person", "note"],
        ["Ada Jones", "a,b"],
        ["Kai", "memo\ncontinued"],
    ]
    for slug, fields in [
        ("csv-split-column", {"input": raw, "column": "name", "separator": "|", "names": "note,Second"}),
        ("csv-merge-columns", {"input": raw, "columns": "name,name"}),
        ("csv-to-json", {"input": "x,x\n1,2"}),
        ("csv-to-json", {"input": "x,y\n1"}),
    ]:
        with pytest.raises(ValueError):
            run(slug, **fields)


@pytest.mark.parametrize("kind", ["Bar", "Line", "Pie", "Scatter", "Histogram"])
def test_distinct_vector_charts(kind):
    chart = run(
        "csv-chart",
        input="x,a,b\n1,1,6\n2,3,8\n3,5,10",
        kind=kind,
        x="x",
        y="a" if kind in ("Pie", "Histogram") else "a,b",
        title="Study & results",
    )
    svg = ET.fromstring(chart.data)
    assert svg.find("s:title", XML).text == "Study & results"
    if kind == "Bar":
        assert len(svg.findall("s:rect/s:title", XML)) == 6
    if kind == "Scatter":
        assert len(svg.findall("s:circle/s:title", XML)) == 6
    if kind == "Line":
        assert len(svg.findall("s:polyline", XML)) == 2
    if kind == "Pie":
        assert len(svg.findall("s:path/s:title", XML)) == 3
    if kind == "Histogram":
        assert sum(int(el.text.rsplit(": ", 1)[-1]) for el in svg.findall("s:rect/s:title", XML)) == 3


def test_chart_grouping_and_domain_edges():
    svg = ET.fromstring(
        run("csv-chart", input="x,a\none,-5\none,2\ntwo,0", x="x", y="a", grouping="Sum per label").data
    )
    assert any(el.text == "one · a: -3" for el in svg.findall("s:rect/s:title", XML))
    assert all(float(el.attrib["height"]) >= 0 for el in svg.findall("s:rect", XML))
    assert (
        ET.fromstring(run("csv-chart", input="x,y\na,1", kind="Pie", y="y").data).find("s:circle", XML)
        is not None
    )
    with pytest.raises(ValueError):
        run("csv-chart", input="x,y\na,-1", kind="Pie", y="y")
    with pytest.raises(ValueError):
        run("csv-chart", input="x,y\n1,not-number", y="y")
    with pytest.raises(ValueError):
        run("csv-chart", input="x,y\nA,1", kind="Scatter", x="x", y="y")


def test_statistics_quantiles_modes_and_denominators():
    sd = dict(run("standard-deviation", input="2 4 4 4 5 5 7 9")["rows"])
    assert sd["Population variance"] == "4" and sd["Population standard deviation"] == "2"
    assert float(sd["Sample variance"]) == pytest.approx(32 / 7)
    out = dict(run("statistics-calculator", input="1 2 2 3 100")["rows"])
    assert out["Mode"] == "2" and out["Outliers (1.5 × IQR)"] == "100"
    p = dict(run("percentile-calculator", input="0 10", percentiles="0,25,90,100")["rows"])
    assert p["P0"] == "0" and p["P25"] == "2.5" and p["P90"] == "9" and p["P100"] == "10"
    assert dict(run("standard-deviation", input="3")["rows"])["Population standard deviation"] == "0"
    with pytest.raises(ValueError):
        run("statistics-calculator", input="1 NaN")
    with pytest.raises(ValueError):
        run("percentile-calculator", input="0 10", percentiles="105")
