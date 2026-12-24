import json
from io import BytesIO

import pdfplumber
import pikepdf
import pytest
from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.catalog.packs.business import TOOLS
from pdfer.catalog.packs.business.documents import DOCUMENTS

BY_ID = {t.slug: t for t in TOOLS}
CALCULATORS = {
    "salary-calculator",
    "roi-calculator",
    "freelance-rate-calculator",
    "profit-margin",
    "markup-calculator",
    "break-even-calculator",
    "revenue-calculator",
    "commission-calculator",
    "roas-calculator",
    "conversion-rate",
    "ctr-calculator",
    "cpm-calculator",
    "cpc-calculator",
}
DOCS = {
    "invoice-generator",
    "receipt-generator",
    "quote-generator",
    "bill-generator",
    "expense-report",
    "packing-slip",
    "invoice-hours",
    "purchase-order",
    "proforma-invoice",
    "credit-note",
}


def run(slug, **params):
    tool = BY_ID[slug]
    return tool.run(tool.inputs(params))


def read(pdf):
    with pdfplumber.open(BytesIO(pdf)) as f:
        return [p.extract_text() for p in f.pages]


def test_registered_category():
    rows = TestClient(app).get("/api/catalog/tools").json()
    assert {r["id"] for r in rows if r["group"] == "Business"} == CALCULATORS | DOCS
    assert len(BY_ID) == 23


@pytest.mark.parametrize("slug", sorted(CALCULATORS))
def test_calculators_reachable(slug):
    r = TestClient(app).post("/api/catalog/" + slug, data={"values": "{}"})
    assert r.status_code == 200 and r.json()["rows"]


@pytest.mark.parametrize("doc", DOCUMENTS, ids=lambda d: d.slug)
def test_each_document_is_a_real_pdf(doc):
    r = TestClient(app).post(
        "/api/catalog/" + doc.slug,
        data={
            "values": json.dumps(
                {
                    "issued": "2026-01-14",
                    "sender": "Café Studio",
                    "recipient": "Northwind & Co.",
                    "number": "T-003",
                }
            )
        },
    )
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
    assert "T-003.pdf" in r.headers["content-disposition"]
    with pikepdf.open(BytesIO(r.content)) as pdf:
        assert len(pdf.pages) == 1 and doc.title in str(pdf.docinfo.Title)
    text = read(r.content)[0]
    assert all(
        s in text for s in (doc.title, "Café Studio", "Northwind & Co.", "T-003", "2026-01-14", "Page 1")
    )


def test_finishing_rounding_expenses_and_packing():
    result = run(
        "invoice-generator",
        items=json.dumps(
            [
                {"description": "Work", "quantity": "3", "price": "12.345"},
                {"description": "Delivery", "quantity": "2", "price": "10"},
            ]
        ),
        discount="10",
        tax="7.5",
    )
    text = read(result.data)[0]
    for expected in ("37.04", "57.04", "-5.70", "3.85", "55.19"):
        assert expected in text
    packed = read(
        run("packing-slip", items='[{"description":"Parcel","sku":"A-3","quantity":3,"price":500}]').data
    )[0]
    assert all(i in packed for i in ("A-3", "Parcel", "Quantity")) and all(
        i not in packed for i in ("500", "Unit price", "USD", "Subtotal")
    )
    expense = read(
        run(
            "expense-report",
            items='[{"date":"2026-04-01","description":"Taxi","category":"Travel","amount":"22.05"}]',
        ).data
    )[0]
    assert (
        "22.05" in expense and "Travel" in expense and "Reimbursement requested" in " ".join(expense.split())
    )


def test_repeat_header_pagination_and_invalid_documents():
    result = run(
        "quote-generator",
        second_date="2026-09-17",
        paper="Letter",
        items=json.dumps(
            [{"description": f"Reference item {i}", "quantity": 1, "price": "1.00"} for i in range(110)]
        ),
    )
    pages = read(result.data)
    assert len(pages) > 2 and "Valid through" in pages[0] and "Reference item 109" in " ".join(pages)
    for i, page in enumerate(pages, 1):
        assert f"Page {i}" in page
        if "Reference item" in page:
            assert "Unit price" in page
    for patch in (
        {"discount": "101"},
        {"issued": "2026-02-30"},
        {"items": "[]"},
        {"items": '[{"description":"X","price":"NaN"}]'},
    ):
        with pytest.raises(ValueError):
            run("invoice-generator", **patch)


def test_business_formulas():
    assert (
        dict(run("salary-calculator", pay="25", hours="40", weeks="50")["rows"])["Yearly"] == "USD 50,000.00"
    )
    assert (
        dict(run("roi-calculator", invested="100", final="121", years="2")["rows"])["Annualized return"]
        == "10.00%"
    )
    assert (
        dict(
            run(
                "freelance-rate-calculator",
                income="75000",
                costs="10000",
                tax="25",
                days="5",
                weeks="44",
                hours="8",
            )["rows"]
        )["Day rate"]
        == "USD 500.00"
    )
    assert dict(run("profit-margin", cost="60", price="100")["rows"])["Profit margin"] == "40.00%"
    assert dict(run("markup-calculator", cost="60", markup="50")["rows"])["Selling price"] == "USD 90.00"
    assert (
        dict(run("break-even-calculator", fixed="100", variable="1", price="4")["rows"])[
            "Whole units to break even"
        ]
        == "34"
    )
    assert run("revenue-calculator", units="10", price="10", growth="10", months="2")["rows"][-1] == [
        2,
        "USD 121.00",
        "USD 331.00",
    ]
    assert (
        dict(run("commission-calculator", sales="500", rate="10", base="125")["rows"])["Total earnings"]
        == "USD 175.00"
    )
    assert dict(run("roas-calculator", spend="5", attributed="20")["rows"])["Return on ad spend"] == "4.00×"
    assert (
        dict(run("cpm-calculator", spend="80", impressions="10000")["rows"])["Cost per thousand impressions"]
        == "USD 8.00"
    )
    assert dict(run("cpc-calculator", spend="80", clicks="40")["rows"])["Cost per click"] == "USD 2.00"
    with pytest.raises(ValueError):
        run("conversion-rate", conversions="1", visitors="0")
    with pytest.raises(ValueError):
        run("ctr-calculator", clicks="-1")
