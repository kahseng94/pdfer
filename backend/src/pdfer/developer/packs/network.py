"""Address arithmetic, permissions, dates and numeric references. All operations are local."""

import ipaddress as ip
import mimetypes
import re
from datetime import datetime, timezone
from urllib.parse import quote, quote_plus, unquote, unquote_plus
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from ..model import Tool, choice, field_spec as f, table

GROUP = "Network and numeric utilities"


def subnet(v):
    net = ip.IPv4Network(v.text().strip(), strict=False)
    reserve = int(net.prefixlen < 31)
    return table(
        ["Property", "Value"],
        [
            ("Network", str(net)),
            ("Subnet mask", str(net.netmask)),
            ("Wildcard", str(net.hostmask)),
            ("Broadcast", str(net.broadcast_address)),
            ("First usable", str(net.network_address + reserve)),
            ("Last usable", str(net.broadcast_address - reserve)),
            ("Usable addresses", str(net.num_addresses - 2 * reserve)),
        ],
    )


def subnets(v):
    net = ip.ip_network(v.text().strip(), strict=False)
    prefix = v.number("prefix", net.prefixlen, net.max_prefixlen, integer=True)
    if 2 ** (prefix - net.prefixlen) > 4096:
        raise ValueError("Limit the output to 4,096 subnets per operation.")
    return table(
        ["Subnet", "First address", "Last address"],
        [(str(n), str(n.network_address), str(n.broadcast_address)) for n in net.subnets(new_prefix=prefix)],
    )


def blocks(v):
    start, end = (ip.ip_address(v.text(k).strip()) for k in ("start", "end"))
    if start.version != end.version or int(end) < int(start):
        raise ValueError("Use two addresses of the same family in ascending order.")
    return "\n".join(map(str, ip.summarize_address_range(start, end)))


def ipv6(v):
    address = ip.IPv6Interface(v.text().strip())
    net, host = address.network, address.ip
    return table(
        ["Property", "Value"],
        [
            ("Compressed", host.compressed),
            ("Expanded", host.exploded),
            ("Prefix", str(net)),
            ("Last address", str(net.broadcast_address)),
            ("Addresses in prefix", str(net.num_addresses)),
            ("IPv4-mapped", str(host.ipv4_mapped or "—")),
            ("Integer", str(int(host))),
        ],
    )


def ip_convert(v):
    raw = v.text().strip()
    if ":" in raw:
        addr = ip.IPv6Address(raw).ipv4_mapped
        if addr is None:
            raise ValueError("Enter IPv4 or an IPv4-mapped IPv6 address.")
    elif "." in raw:
        addr = ip.IPv4Address(raw)
    else:
        base = (
            16
            if raw.lower().startswith("0x")
            else 2
            if raw.lower().startswith("0b") or re.fullmatch("[01]{32}", raw)
            else 10
        )
        addr = ip.IPv4Address(int(raw, base))
    return table(
        ["Representation", "Value"],
        [
            ("IPv4", str(addr)),
            ("Integer", str(int(addr))),
            ("Hex", f"0x{int(addr):08x}"),
            ("Binary", f"{int(addr):032b}"),
            ("IPv4-mapped IPv6", "::ffff:" + str(addr)),
        ],
    )


def parse_mode(raw):
    raw = raw.strip()
    if re.fullmatch(r"[0-7]{3,4}", raw):
        return int(raw, 8)
    if len(raw) == 10 and raw[0] in "-dlcbps":
        raw = raw[1:]
    if not re.fullmatch(r"[r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-]", raw):
        raise ValueError("Use 3–4 octal digits or a symbolic mode such as rwxr-x---.")
    mode = sum(1 << (8 - i) for i, c in enumerate(raw) if c not in "-ST")
    for i, mask in ((2, 0o4000), (5, 0o2000), (8, 0o1000)):
        if raw[i] in "sStT":
            mode |= mask
    return mode


def symbolic(mode):
    bits = [char if mode & (1 << (8 - i)) else "-" for i, char in enumerate("rwxrwxrwx")]
    for i, mask, c in ((2, 0o4000, "s"), (5, 0o2000, "s"), (8, 0o1000, "t")):
        if mode & mask:
            bits[i] = c if bits[i] == "x" else c.upper()
    return "".join(bits)


def chmod(v):
    mode, mask = parse_mode(v.text()), parse_mode(v.text("umask"))
    if mask > 0o777:
        raise ValueError("A umask uses three permission digits.")
    return table(
        ["Property", "Value"],
        [
            ("Octal", f"{mode:04o}"),
            ("Symbolic", symbolic(mode)),
            ("After umask", f"{mode & ~mask:04o}"),
            ("New file with umask", f"{0o666 & ~mask:03o}"),
            ("New directory with umask", f"{0o777 & ~mask:03o}"),
        ],
    )


DATE_FIELDS = [
    f("input", "Unix timestamp or ISO date (empty for now)"),
    choice("units", "Numeric input", ["Auto", "Seconds", "Milliseconds"]),
    f("zone", "IANA time zone", default="UTC"),
]


def timestamp(v):
    try:
        zone = ZoneInfo(v.text("zone").strip() or "UTC")
    except ZoneInfoNotFoundError:
        raise ValueError("Unknown IANA time zone.") from None
    raw = v.text().strip()
    if not raw:
        date = datetime.now(timezone.utc)
    elif re.fullmatch(r"[+-]?\d+(?:\.\d+)?", raw):
        n = float(raw)
        ms = v.text("units") == "Milliseconds" or v.text("units") == "Auto" and abs(n) >= 100_000_000_000
        try:
            date = datetime.fromtimestamp(n / 1000 if ms else n, timezone.utc)
        except (OSError, OverflowError):
            raise ValueError("Timestamp outside the supported date range.") from None
    else:
        date = datetime.fromisoformat(raw)
        if date.tzinfo is None:
            date = date.replace(tzinfo=zone)
    return table(
        ["Representation", "Value"],
        [
            ("Unix seconds", str(date.timestamp())),
            ("Unix milliseconds", str(round(date.timestamp() * 1000))),
            ("UTC", date.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")),
            (f"Local ({zone})", date.astimezone(zone).isoformat()),
        ],
    )


def base(v):
    source, target = (v.number(k, 2, 36, integer=True) for k in ("from", "to"))
    text = v.text().strip().lower()
    alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"
    digits = text.lstrip("+-")
    if (
        not re.fullmatch(r"[+-]?[0-9a-z]+", text)
        or len(text) > 10000
        or any(c not in alphabet[:source] for c in digits)
    ):
        raise ValueError("Enter up to 10,000 valid digits for the input base.")
    value = 0
    for c in digits:
        value = value * source + alphabet.index(c)
    result = []
    while value:
        value, n = divmod(value, target)
        result.append(alphabet[n])
    return ("-" if text.startswith("-") and result else "") + ("".join(reversed(result)) or "0")


def url_codec(v, decode=False):
    form = v.text("space") == "Form (+)"
    if decode:
        if re.search(r"%(?![a-f0-9]{2})", v.text(), re.I):
            raise ValueError("A percent escape needs two hex digits.")
        return (unquote_plus if form else unquote)(v.text(), errors="strict")
    return (quote_plus if form else quote)(v.text(), safe="")


def mime(v):
    types = {
        **mimetypes.common_types,
        **mimetypes.types_map,
        ".wasm": "application/wasm",
        ".webp": "image/webp",
        ".avif": "image/avif",
        ".mjs": "text/javascript",
    }
    q = v.text().strip().lower().split(";", 1)[0]
    if "/" in q:
        result = [(k, t) for k, t in types.items() if t == q]
    else:
        ext = "." + q.rsplit(".", 1)[-1]
        result = [(k, t) for k, t in types.items() if k == ext]
    return table(["Extension", "MIME type"], sorted(result)) if result else "No matching MIME type."


def ascii_table(v):
    control = "NUL SOH STX ETX EOT ENQ ACK BEL BS HT LF VT FF CR SO SI DLE DC1 DC2 DC3 DC4 NAK SYN ETB CAN EM SUB ESC FS GS RS US".split()
    rows = [
        [
            i,
            f"{i:02X}",
            f"{i:03o}",
            f"{i:08b}",
            control[i] if i < 32 else "SPACE" if i == 32 else "DEL" if i == 127 else chr(i),
        ]
        for i in range(128)
    ]
    return table(["Decimal", "Hex", "Octal", "Binary", "Character"], rows)


SPACE = choice("space", "Spaces", ["Percent (%20)", "Form (+)"])
TOOLS = [
    Tool(
        "subnet-calculator",
        "Subnet / CIDR Calculator",
        subnet,
        [f("input", "IPv4 CIDR", default="192.0.2.7/24")],
        "Calculate",
    ),
    Tool(
        "cidr-splitter",
        "Subnet Splitter",
        subnets,
        [f("input", "Network", default="192.0.2.0/24"), f("prefix", "New prefix length", "number", 26)],
        "Split",
    ),
    Tool(
        "ip-range-to-cidr",
        "IP Range to CIDR",
        blocks,
        [f("start", "First address", default="192.0.2.3"), f("end", "Last address", default="192.0.2.19")],
        "Convert",
    ),
    Tool(
        "ipv6-calculator",
        "IPv6 Calculator",
        ipv6,
        [f("input", "IPv6 address or interface", default="2001:db8::1/64")],
        "Inspect",
    ),
    Tool(
        "ip-converter",
        "IP Address Converter",
        ip_convert,
        [f("input", "Address, integer, hex or binary", default="192.0.2.1")],
        "Convert",
    ),
    Tool(
        "chmod-calculator",
        "chmod Calculator",
        chmod,
        [f("input", "Octal or symbolic mode", default="755"), f("umask", "Umask", default="022")],
        "Calculate",
    ),
    Tool(
        "number-base-converter",
        "Number Base Converter",
        base,
        [
            f("input", "Integer", default="ff"),
            f("from", "Input base", "number", 16),
            f("to", "Output base", "number", 10),
        ],
        "Convert",
    ),
    Tool("unix-timestamp", "Unix Timestamp", timestamp, DATE_FIELDS, "Convert", live=True, refresh=1),
    Tool("timestamp-converter", "Timestamp Converter", timestamp, DATE_FIELDS, "Convert"),
    Tool("url-encoder", "URL Encoder", url_codec, [f("input", "Text", default="a b/c"), SPACE], "Encode"),
    Tool(
        "url-decoder",
        "URL Decoder",
        lambda v: url_codec(v, True),
        [f("input", "Encoded component", default="a%20b%2Fc"), SPACE],
        "Decode",
    ),
    Tool(
        "mime-lookup",
        "MIME Type Lookup",
        mime,
        [f("input", "Extension, filename or MIME type", default=".json")],
        "Look up",
    ),
    Tool("ascii-table", "ASCII Table", ascii_table, [], "Show table"),
]
