from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.developer.packs.network import GROUP, TOOLS

BY = {t.slug: t for t in TOOLS}
EXPECTED = [
    "subnet-calculator",
    "cidr-splitter",
    "ip-range-to-cidr",
    "ipv6-calculator",
    "ip-converter",
    "chmod-calculator",
    "number-base-converter",
    "unix-timestamp",
    "timestamp-converter",
    "url-encoder",
    "url-decoder",
    "mime-lookup",
    "ascii-table",
]


def run(slug, **values):
    tool = BY[slug]
    return tool.run(tool.inputs(values))


def test_catalog_group():
    catalog = TestClient(app).get("/api/developer/tools").json()
    assert sorted(t["id"] for t in catalog if t["group"] == GROUP) == sorted(EXPECTED)


def test_network_boundaries():
    import ipaddress

    assert dict(run("subnet-calculator", input="192.0.2.0/31")["rows"])["Usable addresses"] == "2"
    assert len(run("cidr-splitter", input="2001:db8::/126", prefix="128")["rows"]) == 4
    blocks = run("ip-range-to-cidr", start="192.0.2.3", end="192.0.2.19").splitlines()
    assert sum(ipaddress.ip_network(b).num_addresses for b in blocks) == 17
    assert dict(run("ip-converter", input="0xc0000201")["rows"])["IPv4"] == "192.0.2.1"
    assert dict(run("chmod-calculator", input="rwsr-xr-x", umask="022")["rows"])["Octal"] == "4755"
    assert run("number-base-converter", input="f" * 40, **{"from": "16", "to": "10"}) == str(2**160 - 1)
    assert dict(run("timestamp-converter", input="0", zone="UTC")["rows"])["UTC"] == "1970-01-01T00:00:00Z"
    assert run("url-decoder", input=run("url-encoder", input="a b/café")) == "a b/café"
