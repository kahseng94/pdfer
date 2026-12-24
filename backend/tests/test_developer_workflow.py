import json

from fastapi.testclient import TestClient

from pdfer.api import app
from pdfer.developer.packs.workflow import GROUP, TOOLS

BY = {t.slug: t for t in TOOLS}
EXPECTED = [
    "git-commands",
    "gitignore-generator",
    "conventional-commit",
    "git-branch-name",
    "semver-calculator",
    "semver-parser",
    "github-url-parser",
    "browser-info",
    "user-agent",
    "keyboard-tester",
    "http-status",
    "cron-helper",
    "json-to-typescript",
]


def run(slug, **values):
    tool = BY[slug]
    return tool.run(tool.inputs(values))


def test_catalog_group():
    catalog = TestClient(app).get("/api/developer/tools").json()
    assert sorted(t["id"] for t in catalog if t["group"] == GROUP) == sorted(EXPECTED)


def test_project_tools_and_schedules():
    assert run("semver-calculator", input="1.4.2", action="Check npm range", range="^1.2.0") == "Matches"
    assert run("semver-calculator", input="1.0.0-rc.1", action="Compare", other="1.0.0") == "Lower"
    assert (
        run("conventional-commit", scope="ui", description="add search", breaking="rename Search")
        == "feat(ui)!: add search\n\nBREAKING CHANGE: rename Search"
    )
    parsed = json.loads(
        run("github-url-parser", input="https://github.com/x/y/blob/feature/a/src/index.ts", ref="feature/a")
    )
    assert parsed["path"] == "src/index.ts" and "feature/a" in parsed["raw"]
    schedule = run(
        "cron-helper", input="0 9 * * 1-5", zone="UTC", start="2025-01-03T10:00:00+00:00", count="1"
    )
    assert schedule["rows"][0][1] == "2025-01-06T09:00:00+00:00"
    ts = run("json-to-typescript", input='[{"a":1},{"a":2,"x-y":null}]', type="Row")
    assert '"x-y"?: null' in ts and "a: number" in ts
