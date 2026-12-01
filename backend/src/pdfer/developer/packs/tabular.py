"""SQL, structured document formatting and local synthetic fixtures."""

import csv
import io
import json
import math
import random
import re
import uuid
from datetime import date, timedelta
import sqlparse
import yaml
from lxml import etree
from pygments import lex
from pygments.lexers import get_lexer_by_name
from sqlparse import tokens
from ..model import Tool, area, choice, field_spec as f, pretty

GROUP = "SQL, YAML, XML and fixtures"
DIALECTS = ["PostgreSQL", "MySQL", "SQLite", "SQL Server"]
DIALECT = choice("dialect", "SQL dialect", DIALECTS)
TABLE = f("table", "Table name", default="records")
DDL = choice("ddl", "Table definition", ["INSERT only", "CREATE TABLE and INSERT"])
CSV = "name,quantity\nAvery,2\nSam,5"
RECORDS = '[{"name":"Avery","quantity":2},{"name":"Sam","quantity":5}]'


def identifier(s, dialect):
    if not s or "\0" in s:
        raise ValueError("Identifiers must have a name and cannot contain NUL.")
    a, b = ("[", "]") if dialect == "SQL Server" else ('"', '"')
    if dialect == "MySQL":
        a = b = chr(96)
    return a + s.replace(b, b * 2) + b


def literal(x, dialect):
    if x is None:
        return "NULL"
    if isinstance(x, bool):
        return ("1" if x else "0") if dialect in ("SQL Server", "SQLite") else str(x).upper()
    if isinstance(x, (int, float)):
        if isinstance(x, float) and not math.isfinite(x):
            raise ValueError("SQL values must be finite.")
        return str(x)
    if not isinstance(x, str):
        x = json.dumps(x, ensure_ascii=False, separators=(",", ":"))
    if "\0" in x:
        raise ValueError("SQL text values cannot contain NUL.")
    if dialect == "MySQL":
        x = x.replace("\\", "\\\\")
    return ("N" if dialect == "SQL Server" else "") + "'" + x.replace("'", "''") + "'"


def inserts(rows, name, dialect, ddl=False):
    if not isinstance(rows, list) or not rows or not all(isinstance(r, dict) for r in rows):
        raise ValueError("Enter a nonempty JSON array of objects.")
    keys = list(dict.fromkeys(k for row in rows for k in row))
    if not keys or len(keys) * len(rows) > 300000:
        raise ValueError("Use a table with 1 to 300,000 cells.")
    names = [identifier(k, dialect) for k in keys]
    target = identifier(name, dialect)
    statements = []
    if ddl:
        columns = []
        for key, quoted in zip(keys, names):
            types = {type(row[key]) for row in rows if row.get(key) is not None}
            if types == {int}:
                typ = "BIGINT"
            elif types and types <= {float, int}:
                typ = (
                    "FLOAT"
                    if dialect == "SQL Server"
                    else "DOUBLE"
                    if dialect == "MySQL"
                    else "DOUBLE PRECISION"
                )
            elif types == {bool}:
                typ = "BIT" if dialect == "SQL Server" else "BOOLEAN"
            else:
                typ = "NVARCHAR(MAX)" if dialect == "SQL Server" else "TEXT"
            columns.append(quoted + " " + typ)
        statements.append("CREATE TABLE " + target + " (\n  " + ",\n  ".join(columns) + "\n);")
    # SQL Server permits at most 1,000 rows per VALUES constructor.
    for start in range(0, len(rows), 1000):
        values = [
            "(" + ", ".join(literal(row.get(k), dialect) for k in keys) + ")"
            for row in rows[start : start + 1000]
        ]
        statements.append(
            "INSERT INTO " + target + " (" + ", ".join(names) + ") VALUES\n  " + ",\n  ".join(values) + ";"
        )
    return "\n\n".join(statements)


def csv_rows(v):
    separator = {"Comma": ",", "Tab": "\t", "Semicolon": ";"}[v.text("delimiter")]
    reader = csv.reader(io.StringIO(v.text().lstrip("\ufeff"), newline=""), delimiter=separator, strict=True)
    try:
        header = next(reader, [])
        if len(set(header)) != len(header) or not header or not all(header):
            raise ValueError("Use a header row with unique nonempty column names.")
        rows = []
        for row in reader:
            if not row:
                continue
            if len(row) != len(header):
                raise ValueError(f"Row {reader.line_num} has a different number of columns.")
            rows.append(dict(zip(header, row)))
        return rows
    except csv.Error as exc:
        raise ValueError(str(exc)) from exc


def convert_sql(v, csv_input=False):
    rows = csv_rows(v) if csv_input else v.json()
    return inserts(rows, v.text("table"), v.text("dialect"), v.text("ddl") == "CREATE TABLE and INSERT")


def in_clause(v):
    values = v.json() if v.text("format") == "JSON array" else v.text().splitlines()
    if not isinstance(values, list) or not values:
        raise ValueError("Enter a nonempty list of values.")
    return "IN (" + ", ".join(literal(x, v.text("dialect")) for x in values) + ")"


def format_sql(v):
    result = sqlparse.format(v.text(), reindent=True, keyword_case="upper", indent_width=2)
    lexer = get_lexer_by_name(
        {"PostgreSQL": "postgresql", "MySQL": "mysql", "SQL Server": "tsql", "SQLite": "sql"}[
            v.text("dialect")
        ]
    )
    return {"text": result, "tokens": [[str(t), s] for t, s in lex(result, lexer)]}


def minify_sql(v):
    statements = []
    for stmt in sqlparse.parse(v.text()):
        output = []
        for item in stmt.flatten():
            if item.ttype in tokens.Comment and not item.value.startswith(("/*!", "/*+")):
                output.append(" ")
            elif item.is_whitespace:
                output.append(" ")
            else:
                output.append(item.value)
                continue
            if len(output) > 1 and output[-2] == " ":
                output.pop()
        statements.append("".join(output).strip())
    return " ".join(s for s in statements if s)


SCHEMA = '{"id":"integer","name":"name","email":"email","active":"boolean"}'
SCHEMA_FIELDS = [
    area("Field schema", SCHEMA, "schema"),
    f("count", "Rows", "number", 10),
    f("seed", "Random seed (optional)"),
]
NAMES = ("Avery", "Morgan", "Riley", "Sam", "Casey", "Rowan", "Taylor", "Jordan")
SURNAMES = ("Park", "Stone", "Rivera", "Gray", "Bell", "Shaw", "Reed", "Lane")


def generate(v, output=None):
    preset = v.text("preset") or "Custom"
    schema = (
        {"id": "uuid", "name": "name", "email": "email", "joined": "date"}
        if preset == "Users"
        else {
            "id": "uuid",
            "customer": "name",
            "quantity": "integer",
            "total": "decimal",
            "status": ["new", "paid", "shipped"],
        }
        if preset == "Orders"
        else v.json("schema")
    )
    count = v.number("count", 1, 10000, integer=True)
    if (
        not isinstance(schema, dict)
        or not schema
        or not all(isinstance(k, str) and k for k in schema)
        or len(schema) * count > 150000
    ):
        raise ValueError("Use a field map of up to 150,000 generated cells.")
    rng = random.Random(v.text("seed") or None)

    def value(spec, i):
        if isinstance(spec, list) and spec:
            return rng.choice(spec)
        config = spec if isinstance(spec, dict) else {}
        typ = config.get("type", spec)
        if not isinstance(typ, str):
            raise ValueError("Each field needs a type or a nonempty choice list.")
        if typ in ("id", "sequence"):
            return i + 1
        if typ in ("integer", "number"):
            return rng.randint(int(config.get("min", 1)), int(config.get("max", 1000)))
        if typ in ("decimal", "float"):
            return round(rng.uniform(float(config.get("min", 0)), float(config.get("max", 1000))), 2)
        if typ in ("boolean", "bool"):
            return bool(rng.getrandbits(1))
        if typ == "uuid":
            return str(uuid.UUID(int=rng.getrandbits(128), version=4))
        if typ == "date":
            return (date(2020, 1, 1) + timedelta(days=rng.randrange(3650))).isoformat()
        if typ == "email":
            return f"user{i + 1}.{rng.randrange(10000)}@example.test"
        if typ == "name":
            return rng.choice(NAMES) + " " + rng.choice(SURNAMES)
        if typ in ("string", "text"):
            return "sample-" + str(rng.randrange(1000000))
        raise ValueError(f"Unknown field type {typ!r}.")

    rows = [{k: value(spec, i) for k, spec in schema.items()} for i in range(count)]
    output = output or v.text("output")
    if output == "CSV":
        buf = io.StringIO()
        writer = csv.DictWriter(buf, fieldnames=list(schema))
        writer.writeheader()
        writer.writerows(rows)
        return buf.getvalue()
    if output == "SQL":
        return inserts(rows, "records", "PostgreSQL")
    if output == "TypeScript":
        return "export const records = " + pretty(rows) + " as const;\n"
    return pretty(rows)


class UniqueYaml(yaml.SafeLoader):
    def construct_mapping(self, node, deep=False):
        keys = [
            self.construct_object(k, deep=True) for k, _ in node.value if k.tag != "tag:yaml.org,2002:merge"
        ]
        if len(set(keys)) != len(keys):
            raise ValueError("Duplicate YAML mapping key.")
        return super().construct_mapping(node, deep)


def load_yaml(text):
    try:
        if sum(isinstance(e, yaml.AliasEvent) for e in yaml.parse(text)) > 100:
            raise ValueError("Use at most 100 YAML aliases.")
        value = yaml.load(text, Loader=UniqueYaml)
        # Expanded JSON must remain bounded even when a YAML alias is shared at many levels.
        budget = 100000

        def check(x, parents):
            nonlocal budget
            budget -= 1
            if budget < 0 or id(x) in parents:
                raise ValueError("YAML aliases expand beyond the supported document size.")
            if isinstance(x, (list, dict)):
                for child in x.values() if isinstance(x, dict) else x:
                    check(child, parents | {id(x)})

        check(value, set())
        return value
    except yaml.YAMLError as exc:
        raise ValueError(str(exc)) from exc


def yaml_convert(v):
    if v.text("direction") == "JSON to YAML":
        return yaml.safe_dump(v.json(), sort_keys=False, allow_unicode=True)
    data = load_yaml(v.text())
    if v.text("direction") == "Format YAML":
        return yaml.safe_dump(data, sort_keys=False, allow_unicode=True)

    def compatible(obj):
        if isinstance(obj, dict):
            if not all(isinstance(k, str) for k in obj):
                raise ValueError("JSON object keys must be strings.")
            return {k: compatible(val) for k, val in obj.items()}
        if isinstance(obj, list):
            return [compatible(x) for x in obj]
        if isinstance(obj, date):
            return obj.isoformat()
        return obj

    return pretty(compatible(data))


def xml(v, validate=False):
    raw = v.text().strip()
    raw = re.sub(r"(<\?xml\b[^?>]*?)\s+encoding\s*=\s*(['\"]).*?\2", r"\1", raw, count=1, flags=re.I)
    try:
        doc = etree.parse(
            io.BytesIO(raw.encode()),
            etree.XMLParser(
                resolve_entities=False, no_network=True, load_dtd=False, remove_blank_text=not validate
            ),
        )
    except etree.XMLSyntaxError as e:
        raise ValueError(f"{e.msg} (line {e.lineno}, column {e.position[1]})") from None
    return (
        "Well-formed XML."
        if validate
        else etree.tostring(doc, encoding="unicode", pretty_print=v.text("mode") == "Pretty")
    )


SQL = area("SQL", "select id, name from users where active = true order by name;")
XML = area("XML", "<report><row>One</row><row>Two</row></report>")
YAML = area("Document", "name: Avery\nactive: true")
TOOLS = [
    Tool(
        "csv-to-sql",
        "CSV to SQL INSERT",
        lambda v: convert_sql(v, True),
        [
            area("CSV", CSV),
            choice("delimiter", "Delimiter", ["Comma", "Semicolon", "Tab"]),
            TABLE,
            DIALECT,
            DDL,
        ],
        "Generate SQL",
    ),
    Tool(
        "json-to-sql",
        "JSON to SQL INSERT",
        convert_sql,
        [area("JSON rows", RECORDS), TABLE, DIALECT, DDL],
        "Generate SQL",
    ),
    Tool(
        "sql-insert-generator",
        "SQL INSERT Generator",
        convert_sql,
        [area("Rows as JSON", RECORDS), TABLE, DIALECT, DDL],
        "Generate INSERTs",
    ),
    Tool(
        "sql-in-clause",
        "SQL IN Clause Generator",
        in_clause,
        [
            area("Values", "Avery\nSam"),
            choice("format", "Input format", ["One per line", "JSON array"]),
            DIALECT,
        ],
        "Generate clause",
    ),
    Tool("sql-formatter", "SQL Formatter", format_sql, [SQL, DIALECT], "Format SQL"),
    Tool("sql-minifier", "SQL Minifier", minify_sql, [SQL], "Minify SQL"),
    Tool(
        "mock-data-generator",
        "Mock Data Generator",
        generate,
        [
            choice("preset", "Dataset", ["Users", "Orders", "Custom"]),
            *SCHEMA_FIELDS,
            choice("output", "Output", ["JSON", "CSV", "SQL", "TypeScript"]),
        ],
        "Generate data",
    ),
    Tool(
        "mock-csv",
        "Mock CSV Generator",
        lambda v: generate(v, "CSV"),
        SCHEMA_FIELDS,
        "Generate CSV",
        "Field types include integer, decimal, boolean, uuid, date, name, email, string, sequence and arrays of choices.",
    ),
    Tool(
        "mock-json",
        "Mock JSON Generator",
        lambda v: generate(v, "JSON"),
        SCHEMA_FIELDS,
        "Generate JSON",
        "Use a field map with type names, choice lists or numeric ranges.",
    ),
    Tool(
        "yaml-json",
        "YAML ⇄ JSON",
        yaml_convert,
        [YAML, choice("direction", "Direction", ["YAML to JSON", "JSON to YAML"])],
        "Convert",
    ),
    Tool(
        "yaml-formatter",
        "YAML Formatter",
        yaml_convert,
        [YAML, choice("direction", "Output", ["Format YAML", "YAML to JSON"])],
        "Format",
    ),
    Tool(
        "xml-formatter",
        "XML Formatter",
        xml,
        [XML, choice("mode", "Layout", ["Pretty", "Minify"])],
        "Format XML",
    ),
    Tool("xml-validator", "XML Validator", lambda v: xml(v, True), [XML], "Validate XML"),
]
