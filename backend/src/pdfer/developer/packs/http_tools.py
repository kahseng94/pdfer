"""URL transformations and request generators. Commands are formatted as text."""

import json
import re
import shlex
from urllib.parse import parse_qsl, unquote_plus, urlencode, urlsplit, urlunsplit

from ..model import Tool, area, choice, field_spec as f, pretty, table

GROUP = "URLs and HTTP"
URL = f("url", "URL", default="https://example.com/api/items")
METHOD = choice("method", "Method", ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])
FIELDS = [
    URL,
    METHOD,
    area("Headers (one Name: value per line)", "Accept: application/json", "headers"),
    area("Request body", "", "body"),
]
PARAMS = "https://example.com/search?q=local&q=private#results"
TRACKERS = {
    "fbclid",
    "gclid",
    "dclid",
    "msclkid",
    "mc_cid",
    "mc_eid",
    "igshid",
    "yclid",
    "_ga",
    "gbraid",
    "wbraid",
}


def address(raw, http=True):
    result = urlsplit(raw.strip())
    if not result.scheme or (http and (result.scheme not in ("http", "https") or not result.hostname)):
        raise ValueError("Enter an absolute HTTP or HTTPS URL." if http else "Enter an absolute URL.")
    _ = result.port
    return result


def parse(v):
    u = address(v.text("url"), False)
    return pretty(
        {
            "scheme": u.scheme,
            "host": u.hostname,
            "port": u.port,
            "path": u.path,
            "query": u.query,
            "fragment": u.fragment,
            "parameters": parse_qsl(u.query, keep_blank_values=True),
        }
    )


def clean(v, utm_only=False):
    u = address(v.text("url"))

    def keep(pair):
        name = unquote_plus(pair.split("=", 1)[0]).lower()
        return not name.startswith("utm_") and (utm_only or name not in TRACKERS)

    return urlunsplit(u._replace(query="&".join(p for p in u.query.split("&") if keep(p))))


def pairs(text):
    if text.lstrip().startswith(("{", "[")):
        val = json.loads(text)
        if isinstance(val, dict):
            return [
                (k, str(item))
                for k, value in val.items()
                for item in (value if isinstance(value, list) else [value])
            ]
        if not isinstance(val, list) or not all(isinstance(x, list) and len(x) == 2 for x in val):
            raise ValueError("Use a JSON object or an array of key/value pairs.")
        return [(str(k), str(v)) for k, v in val]
    result = []
    for line in text.splitlines():
        if not line.strip():
            continue
        k, sep, v = line.partition("=")
        if not sep:
            raise ValueError("Use one key=value pair per line.")
        result.append((k, v))
    return result


def query_pairs(v):
    s = v.text().strip()
    query = urlsplit(s).query if re.match(r"^[a-z][\w+.-]*://", s, re.IGNORECASE) else s.lstrip("?").split("#", 1)[0]
    return table(["Key", "Value"], parse_qsl(query, keep_blank_values=True))


def campaign(v):
    u = address(v.text("url"))
    new = {f"utm_{k}": v.text(k) for k in ("source", "medium", "campaign", "term", "content") if v.text(k)}
    retained = [p for p in u.query.split("&") if p and unquote_plus(p.split("=", 1)[0]) not in new]
    return urlunsplit(u._replace(query="&".join(retained + ([urlencode(new)] if new else []))))


def headers(text):
    result = {}
    for line in text.splitlines():
        if not line.strip():
            continue
        name, sep, value = line.partition(":")
        name = name.strip()
        if not sep or not re.fullmatch(r"[!#$%&'*+.^_\x60|~A-Za-z0-9-]+", name) or "\0" in value:
            raise ValueError("Use one HTTP header per line.")
        existing = next((k for k in result if k.lower() == name.lower()), name)
        result[existing] = (result[existing] + ", " if existing in result else "") + value.strip()
    return result


def curl_parse(command):
    try:
        parts = shlex.split(command.replace("\\\r\n", "").replace("\\\n", ""))
    except ValueError as e:
        raise ValueError("Invalid shell quoting.") from e
    if not parts or parts[0] != "curl":
        raise ValueError("Begin the command with curl.")
    method = None
    url = ""
    hdr = []
    bodies = []
    i = 1
    while i < len(parts):
        tok = parts[i]
        i += 1
        if tok in ("--silent", "-s", "-S", "-sS", "--show-error", "--"):
            continue
        flag, eq, attached = tok.partition("=") if tok.startswith("--") else (tok, "", "")
        if not eq and not tok.startswith("--") and len(tok) > 2 and tok[:2] in ("-X", "-H", "-d"):
            flag, eq, attached = tok[:2], "=", tok[2:]
        if flag in (
            "-X",
            "--request",
            "--url",
            "-H",
            "--header",
            "-d",
            "--data",
            "--data-raw",
            "--data-binary",
            "--json",
        ):
            if not eq and i >= len(parts):
                raise ValueError(f"Missing value for {flag}.")
            arg = attached if eq else parts[i]
            if not eq:
                i += 1
            if flag in ("-X", "--request"):
                method = arg.upper()
            elif flag == "--url":
                url = arg
            elif flag in ("-H", "--header"):
                hdr.append(arg)
            else:
                if arg.startswith("@") and flag != "--data-raw":
                    raise ValueError("Paste the file contents instead of referring to a shell file.")
                bodies.append(arg)
                if flag == "--json":
                    hdr.extend(["Content-Type: application/json", "Accept: application/json"])
        elif tok.startswith("-"):
            raise ValueError(f"Unsupported cURL option {tok}.")
        elif url:
            raise ValueError("Convert one request URL at a time.")
        else:
            url = tok
    address(url)
    if bodies and not any(line.lower().startswith("content-type:") for line in hdr):
        hdr.append("Content-Type: application/x-www-form-urlencoded")
    return method or ("POST" if bodies else "GET"), url, headers("\n".join(hdr)), "&".join(bodies)


def snippet(method, url, hdr, body, language):
    address(url)
    if not re.fullmatch("[A-Z]+", method):
        raise ValueError("Invalid HTTP method.")
    js = lambda s: json.dumps(s, ensure_ascii=False)
    if language == "cURL":
        args = ["curl", "-X", method]
        for k, value in hdr.items():
            args += ["-H", k + ": " + value]
        if body:
            args += ["--data-raw", body]
        return shlex.join(args + ["--", url])
    if language == "HTTPie":
        args = ["http", "--ignore-stdin"]
        if body:
            args += ["--raw", body]
        return shlex.join(args + [method, url] + [k + ":" + value for k, value in hdr.items()])
    if language == "fetch":
        return (
            "const response = await fetch("
            + js(url)
            + ", "
            + pretty({"method": method, "headers": hdr, **({"body": body} if body else {})})
            + ");\nconsole.log(response.status, await response.text());"
        )
    if language == "Axios":
        return (
            "const response = await axios("
            + pretty(
                {"method": method.lower(), "url": url, "headers": hdr, **({"data": body} if body else {})}
            )
            + ");\nconsole.log(response.data);"
        )
    if language == "Python":
        return (
            f"import requests\n\nresponse = requests.request({method!r}, {url!r}, headers={hdr!r}"
            + (f", data={body!r}.encode('utf-8')" if body else "")
            + ", timeout=30)\nprint(response.status_code, response.text)"
        )
    if language == "Go":
        lines = [
            "package main",
            "",
            'import ("fmt"; "io"; "net/http"; "strings"; "time")',
            "",
            "func main() {",
            f"    req, err := http.NewRequest({js(method)}, {js(url)}, strings.NewReader({js(body)}))",
            "    if err != nil { panic(err) }",
        ]
        lines += [f"    req.Header.Set({js(k)}, {js(val)})" for k, val in hdr.items()]
        return "\n".join(
            lines
            + [
                "    client := http.Client{Timeout: 30 * time.Second}",
                "    res, err := client.Do(req)",
                "    if err != nil { panic(err) }",
                "    defer res.Body.Close()",
                "    b, err := io.ReadAll(res.Body)",
                "    if err != nil { panic(err) }",
                "    fmt.Println(res.Status, string(b))",
                "}",
            ]
        )
    php = lambda s: "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'"
    fields = [
        "CURLOPT_CUSTOMREQUEST => " + php(method),
        "CURLOPT_RETURNTRANSFER => true",
        "CURLOPT_TIMEOUT => 30",
        "CURLOPT_HTTPHEADER => [" + ", ".join(php(k + ": " + val) for k, val in hdr.items()) + "]",
    ]
    if body:
        fields.append("CURLOPT_POSTFIELDS => " + php(body))
    return (
        "<?php\n$ch = curl_init("
        + php(url)
        + ");\ncurl_setopt_array($ch, [\n    "
        + ",\n    ".join(fields)
        + "\n]);\necho curl_exec($ch);\ncurl_close($ch);"
    )


def generate(lang):
    return lambda v: snippet(
        v.text("method"), v.text("url"), headers(v.text("headers")), v.text("body"), lang
    )


HEADER_INFO = {
    "Accept": "Response media types the client accepts.",
    "Accept-Encoding": "Response compression formats the client accepts.",
    "Accept-Language": "Preferred response languages.",
    "Authorization": "Credentials supplied for this request.",
    "Cache-Control": "Cache directives for storage and revalidation.",
    "Content-Type": "Media type and optional character encoding.",
    "Content-Length": "Length of the message body in bytes.",
    "Content-Encoding": "Encoding applied to the body.",
    "Content-Disposition": "Inline or attachment handling and a suggested filename.",
    "Cookie": "Client cookies sent to the server.",
    "Set-Cookie": "A cookie the server asks the client to store.",
    "ETag": "A validator representing a resource version.",
    "If-None-Match": "Conditional request using one or more entity tags.",
    "If-Match": "Require the current entity tag to match.",
    "Last-Modified": "When the representation was last modified.",
    "If-Modified-Since": "Request changes since a timestamp.",
    "Location": "Redirect or newly created resource URL.",
    "Origin": "Origin that initiated a request.",
    "Referer": "Referring URL under the referrer policy.",
    "User-Agent": "Identifies client software.",
    "Vary": "Request headers that affect the chosen representation.",
    "WWW-Authenticate": "Authentication challenge.",
    "Retry-After": "Delay or date before retrying.",
    "Allow": "Methods supported by the resource.",
    "Access-Control-Allow-Origin": "Origin permitted to read a cross-origin response.",
    "Access-Control-Allow-Methods": "Methods allowed by CORS preflight.",
    "Access-Control-Allow-Headers": "Request headers allowed by CORS preflight.",
    "Content-Security-Policy": "Resource and execution policy.",
    "Strict-Transport-Security": "Duration of the HTTPS-only policy.",
    "Range": "Requested byte range.",
    "Content-Range": "Range carried in a response.",
    "Link": "A related resource with link attributes.",
    "Host": "Target authority.",
    "Transfer-Encoding": "Transfer coding of the HTTP message.",
}
TOOLS = [
    Tool("url-parser", "URL Parser", parse, [URL], "Parse"),
    Tool(
        "url-cleaner",
        "URL Cleaner",
        clean,
        [f("url", "URL", default=PARAMS.replace("#", "&utm_source=news#"))],
        "Remove trackers",
    ),
    Tool("utm-cleaner", "UTM Cleaner", lambda v: clean(v, True), [URL], "Remove UTM parameters"),
    Tool(
        "query-string-builder",
        "Query String Builder",
        lambda v: "?" + urlencode(pairs(v.text())),
        [area("Parameters (key=value lines or JSON)", "q=blue sky\npage=1")],
        "Build query",
    ),
    Tool(
        "query-string-parser",
        "Query String Parser",
        query_pairs,
        [area("URL or query string", PARAMS)],
        "Parse query",
    ),
    Tool(
        "utm-builder",
        "UTM Link Builder",
        campaign,
        [URL]
        + [
            f(k, k.title(), default="newsletter" if k == "source" else "")
            for k in ("source", "medium", "campaign", "term", "content")
        ],
        "Build URL",
    ),
    Tool(
        "http-client",
        "HTTP Client",
        None,
        FIELDS,
        "Send request",
        "Send one request to the URL you enter. The browser applies CORS. The desktop client sends the entered headers without using saved cookies.",
    ),
    Tool(
        "curl-converter",
        "cURL Converter",
        lambda v: snippet(*curl_parse(v.text()), v.text("language")),
        [
            area("cURL command", "curl -H 'Accept: application/json' https://example.com/items"),
            choice("language", "Convert to", ["fetch", "Axios", "Python", "Go", "PHP", "HTTPie"]),
        ],
        "Convert",
    ),
    Tool("curl-generator", "cURL Generator", generate("cURL"), FIELDS, "Generate cURL"),
    Tool("fetch-generator", "fetch() Code Generator", generate("fetch"), FIELDS, "Generate fetch"),
    Tool("axios-generator", "Axios Code Generator", generate("Axios"), FIELDS, "Generate Axios"),
    Tool("httpie-generator", "HTTPie Command Generator", generate("HTTPie"), FIELDS, "Generate HTTPie"),
    Tool(
        "http-headers-reference",
        "HTTP Headers Reference",
        lambda v: table(
            ["Header", "Meaning"],
            [(k, t) for k, t in sorted(HEADER_INFO.items()) if v.text().lower() in (k + " " + t).lower()],
        ),
        [f("input", "Header name or keyword")],
        "Find headers",
    ),
]
