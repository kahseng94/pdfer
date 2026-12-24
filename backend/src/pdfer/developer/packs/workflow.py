"""Project conventions, runtime inspection, schedules and generated type definitions."""

import json
import re
import unicodedata
from datetime import datetime
from http import HTTPStatus
from urllib.parse import quote, unquote, urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from cron_descriptor import get_description
from croniter import croniter
from semantic_version import NpmSpec, Version
from ua_parser import parse

from ..model import Tool, area, choice, field_spec as f, pretty, table

GROUP = "Git and runtime"
GIT = [
    ("Inspect", "git status --short --branch", "See the current branch and changed paths."),
    ("Inspect", "git diff", "Read unstaged changes."),
    ("Inspect", "git diff --staged", "Review the next commit."),
    ("History", "git log --oneline --decorate --graph", "Browse branch history."),
    ("History", "git show HEAD", "Inspect the current commit."),
    ("History", "git blame -- <file>", "Find the last commit touching each line."),
    ("Branch", "git switch -c <branch>", "Create a branch at the current commit."),
    ("Branch", "git switch <branch>", "Switch working branches."),
    ("Branch", "git branch --merged", "See branches integrated into the current tip."),
    ("Commit", "git add -p", "Select changes to stage."),
    ("Commit", "git commit -m <message>", "Commit the staged changes."),
    ("Sync", "git fetch origin", "Refresh remote-tracking branches."),
    ("Sync", "git pull --ff-only", "Advance only when a fast-forward is possible."),
    ("Sync", "git push -u origin <branch>", "Publish a branch and set its upstream."),
    ("Undo", "git restore --staged -- <file>", "Unstage a file while keeping its edits."),
    ("Undo", "git revert <commit>", "Create a new commit that reverses an existing change."),
    ("Worktrees", "git worktree list", "List linked checkouts."),
    ("Worktrees", "git worktree add -b <branch> <path>", "Start an isolated branch checkout."),
]
IGNORES = {
    "Node": ["node_modules/", "npm-debug.log*", "coverage/", ".env.local"],
    "Python": ["__pycache__/", "*.py[cod]", ".venv/", ".pytest_cache/", "*.egg-info/"],
    "Go": ["*.test", "*.out", "/bin/"],
    "Rust": ["/target/", "**/*.rs.bk"],
    "Next.js": [".next/", "out/", "next-env.d.ts"],
    "macOS": [".DS_Store", "._*"],
    "Windows": ["Thumbs.db", "Desktop.ini"],
    "VS Code": [".vscode/*", "!.vscode/extensions.json"],
    "JetBrains": [".idea/", "*.iml"],
}


def gitignore(v):
    chosen = [s.strip().lower() for s in v.text().split(",") if s.strip()]
    names = {n.lower(): n for n in IGNORES}
    if not chosen or any(k not in names for k in chosen):
        raise ValueError("Choose from " + ", ".join(IGNORES) + ".")
    return (
        "\n\n".join("# " + names[k] + "\n" + "\n".join(IGNORES[names[k]]) for k in dict.fromkeys(chosen))
        + "\n"
    )


def commit(v):
    desc, scope = v.text("description").strip(), v.text("scope").strip()
    if not desc or any(c in desc + scope for c in "\r\n") or any(c in scope for c in "()"):
        raise ValueError("Enter a one-line description and optional plain scope.")
    breaking = v.text("breaking").strip()
    head = v.text("type") + (f"({scope})" if scope else "") + ("!" if breaking else "") + ": " + desc
    return "\n\n".join(
        part
        for part in (head, v.text("body").strip(), "BREAKING CHANGE: " + breaking if breaking else "")
        if part
    )


def branch(v):
    def slug(s):
        return re.sub(
            r"[^a-z0-9]+", "-", unicodedata.normalize("NFKD", s.lower()).encode("ascii", "ignore").decode()
        ).strip("-")

    tail = "-".join(x for x in (slug(v.text("ticket")), slug(v.text("description"))) if x)
    if not tail:
        raise ValueError("Enter a ticket or a description containing letters or digits.")
    prefix = v.text("prefix").strip("/")
    if prefix.startswith("-") or prefix and not re.fullmatch(r"[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*", prefix):
        raise ValueError("Use letters, digits, hyphens or slashes in the prefix.")
    return (prefix + "/" if prefix else "") + tail


def version(raw):
    try:
        return Version(raw.strip().removeprefix("v"))
    except ValueError:
        raise ValueError("Enter a complete semantic version such as 1.4.0-beta.1+build.3.") from None


def parts(v):
    n = version(v.text())
    return pretty(
        {
            "major": n.major,
            "minor": n.minor,
            "patch": n.patch,
            "prerelease": list(n.prerelease),
            "build": list(n.build),
        }
    )


def semver(v):
    n = version(v.text())
    task = v.text("action")
    if task == "Check npm range":
        return "Matches" if NpmSpec(v.text("range")).match(n) else "Outside range"
    if task == "Compare":
        other = version(v.text("other"))
        return "Lower" if n < other else "Higher" if n > other else "Equal precedence"
    return str({"Bump major": n.next_major, "Bump minor": n.next_minor, "Bump patch": n.next_patch}[task]())


def github(v):
    raw = v.text().strip()
    if raw.startswith("git@github.com:"):
        raw = "https://github.com/" + raw.split(":", 1)[1]
    u = urlsplit(raw)
    if (
        u.hostname != "github.com"
        or u.scheme not in ("https", "http", "ssh")
        or (u.username and u.username != "git")
    ):
        raise ValueError("Enter a GitHub repository, tree, blob or SSH clone URL.")
    path = [unquote(s) for s in u.path.strip("/").split("/")]
    if len(path) < 2 or not all(
        re.fullmatch(r"[A-Za-z0-9_.-]+", s) and s not in (".", "..") for s in path[:2]
    ):
        raise ValueError("Include the repository owner and name.")
    owner, repo = path[0], path[1].removesuffix(".git")
    if not repo:
        raise ValueError("Missing repository name.")
    base = f"https://github.com/{owner}/{repo}"
    ref = v.text("ref").strip()
    rest = ""
    if len(path) > 2 and path[2] in ("blob", "tree"):
        tail = "/".join(path[3:])
        ref = ref or (path[3] if len(path) > 3 else "")
        if not ref or not (tail == ref or tail.startswith(ref + "/")):
            raise ValueError("The supplied ref must begin the tree or blob path.")
        rest = tail[len(ref) :].lstrip("/")
    resolved = ref or "HEAD"
    result = {
        "owner": owner,
        "repository": repo,
        "ref": resolved,
        "path": rest,
        "repositoryUrl": base,
        "httpsClone": base + ".git",
        "sshClone": f"git@github.com:{owner}/{repo}.git",
        "zip": base + "/archive/" + quote(resolved, safe="/") + ".zip",
    }
    if rest and len(path) > 2 and path[2] == "blob":
        result["raw"] = f"https://raw.githubusercontent.com/{owner}/{repo}/" + quote(
            resolved + "/" + rest, safe="/"
        )
    return pretty(result)


def agent(v):
    parsed = parse(v.text())

    def name(part):
        if not part:
            return "Unknown"
        return " ".join(
            filter(
                None,
                [
                    part.family,
                    ".".join(
                        str(x)
                        for x in (
                            getattr(part, "major", None),
                            getattr(part, "minor", None),
                            getattr(part, "patch", None),
                        )
                        if x
                    ),
                ],
            )
        )

    ua = v.text()
    engine = (
        "Gecko"
        if "Gecko/" in ua and "like Gecko" not in ua
        else "Blink"
        if re.search(r"(Chrome|Chromium|Edg)/", ua)
        else "WebKit"
        if "AppleWebKit/" in ua
        else "Trident"
        if "Trident/" in ua
        else "Unknown"
    )
    return table(
        ["Property", "Detected value"],
        [
            ("Browser", name(parsed.user_agent)),
            ("Engine", engine),
            ("Operating system", name(parsed.os)),
            ("Device", name(parsed.device)),
        ],
    )


def statuses(v):
    q = v.text().strip().lower()
    rows = [
        [
            s.value,
            s.phrase,
            s.description
            or {
                1: "Interim information",
                2: "Successful request",
                3: "Redirection or cache validation",
                4: "Client-side request issue",
                5: "Server-side issue",
            }[s.value // 100],
        ]
        for s in HTTPStatus
    ]
    return table(
        ["Code", "Meaning", "Usage"], [r for r in rows if not q or q in " ".join(map(str, r)).lower()]
    )


def cron(v):
    expr = v.text().strip()
    if len(expr.split()) != 5:
        raise ValueError("Use five cron fields: minute, hour, day of month, month and weekday.")
    try:
        zone = ZoneInfo(v.text("zone").strip())
    except ZoneInfoNotFoundError:
        raise ValueError("Unknown IANA time zone.") from None
    date = datetime.fromisoformat(v.text("start")) if v.text("start").strip() else datetime.now(zone)
    date = date.replace(tzinfo=zone) if not date.tzinfo else date.astimezone(zone)
    count = v.number("count", 1, 100, integer=True)
    try:
        iterator = croniter(expr, date, ret_type=datetime)
        return {
            "text": get_description(expr),
            **table(
                ["Run", "Local time"],
                [(i + 1, iterator.get_next(datetime).isoformat()) for i in range(count)],
            ),
        }
    except (ValueError, KeyError) as e:
        raise ValueError(f"Invalid schedule: {e}") from None


def typescript(v):
    root = v.text("type").strip()
    reserved = set(
        "break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield await any unknown never number boolean string symbol bigint object undefined type".split()
    )
    if not re.fullmatch(r"[A-Za-z_$][\w$]*", root) or root in reserved:
        raise ValueError("Choose a valid TypeScript type name.")

    def describe(vals, indent):
        results = []
        for kind in dict.fromkeys(type(x) for x in vals):
            subset = [x for x in vals if type(x) is kind]
            if kind is list:
                children = [child for arr in subset for child in arr]
                typ = "Array<" + (describe(children, indent) if children else "unknown") + ">"
            elif kind is dict:
                fields = []
                for k in sorted({k for obj in subset for k in obj}):
                    key = k if re.fullmatch(r"[A-Za-z_$][\w$]*", k) else json.dumps(k, ensure_ascii=False)
                    optional = "" if all(k in obj for obj in subset) else "?"
                    fields.append(
                        "  " * (indent + 1)
                        + key
                        + optional
                        + ": "
                        + describe([obj[k] for obj in subset if k in obj], indent + 1)
                        + ";"
                    )
                typ = "{\n" + "\n".join(fields) + "\n" + "  " * indent + "}"
            else:
                typ = {str: "string", int: "number", float: "number", bool: "boolean", type(None): "null"}[
                    kind
                ]
            if typ not in results:
                results.append(typ)
        return " | ".join(results)

    data = v.json()
    return (
        "export interface " + root + " " + describe([data], 0)
        if isinstance(data, dict)
        else "export type " + root + " = " + describe([data], 0) + ";"
    ) + "\n"


TOOLS = [
    Tool(
        "git-commands",
        "Git Command Reference",
        lambda v: table(
            ["Topic", "Command", "When to use it"],
            [r for r in GIT if v.text().lower() in " ".join(r).lower()],
        ),
        [f("input", "Find a command or topic")],
        "Search",
    ),
    Tool(
        "gitignore-generator",
        "Gitignore Generator",
        gitignore,
        [
            f(
                "input",
                "Templates, separated by commas",
                default="Node, Python, macOS",
                hint=", ".join(IGNORES),
            )
        ],
        "Generate",
    ),
    Tool(
        "conventional-commit",
        "Conventional Commit Builder",
        commit,
        [
            choice("type", "Type", "feat fix docs style refactor perf test build ci chore revert".split()),
            f("scope", "Scope (optional)"),
            f("description", "Description", default="add export options"),
            area("Body", "", "body"),
            area("Breaking change (optional)", "", "breaking"),
        ],
        "Build message",
    ),
    Tool(
        "git-branch-name",
        "Git Branch Name Generator",
        branch,
        [
            f("prefix", "Prefix", default="feature"),
            f("ticket", "Ticket", default="DEMO-12"),
            f("description", "Description", default="Improve search"),
        ],
        "Build name",
    ),
    Tool(
        "semver-parser",
        "SemVer Parser",
        parts,
        [f("input", "Semantic version", default="1.2.3-beta.1+build.7")],
        "Parse",
    ),
    Tool(
        "semver-calculator",
        "SemVer Calculator",
        semver,
        [
            f("input", "Version", default="1.2.3"),
            choice(
                "action",
                "Operation",
                ["Bump patch", "Bump minor", "Bump major", "Compare", "Check npm range"],
            ),
            f("other", "Comparison version", default="2.0.0"),
            f("range", "npm range", default="^1.2.0"),
        ],
        "Calculate",
    ),
    Tool(
        "github-url-parser",
        "GitHub URL Parser",
        github,
        [
            f("input", "GitHub URL", default="https://github.com/example/project/blob/main/src/app.ts"),
            f("ref", "Exact ref if it contains slashes"),
        ],
        "Parse",
    ),
    Tool("browser-info", "Browser Info", None, [], "Inspect browser"),
    Tool(
        "user-agent", "User-Agent Inspector", agent, [area("User agent (empty uses this browser)")], "Inspect"
    ),
    Tool("keyboard-tester", "Keyboard Inspector", None, [], "Inspect"),
    Tool("http-status", "HTTP Status Codes", statuses, [f("input", "Code or description")], "Find codes"),
    Tool(
        "cron-helper",
        "Cron Expression Helper",
        cron,
        [
            f("input", "Cron expression", default="0 9 * * 1-5"),
            f("zone", "IANA time zone", default="UTC"),
            f("start", "Start time (ISO, optional)"),
            f("count", "Next runs", "number", 5),
        ],
        "Preview runs",
    ),
    Tool(
        "json-to-typescript",
        "JSON to TypeScript",
        typescript,
        [
            area("JSON", '[{"name":"Avery"},{"name":"Sam","active":true}]'),
            f("type", "Root type name", default="RecordData"),
        ],
        "Generate types",
    ),
]
