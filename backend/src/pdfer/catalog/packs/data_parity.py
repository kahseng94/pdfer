"""CSV tools whose inputs and results stay in the browser."""

from pdfer.developer.model import Tool, area, choice, upload

GROUP = "Data"
DELIMITERS = ["Comma", "Semicolon", "Tab", "Pipe"]
HEADER = choice("header", "First row", ["Column names", "Data"])
SAMPLE = "Name,Quarter,Sales\nAvery,1,100\nKai,2,120\nSam,3,\nSam,4,250"


def fields(source="Auto", sample=SAMPLE):
    return [
        area("Paste delimited text", sample),
        upload("Or choose a file", accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"),
        choice("delimiter", "Input delimiter", ["Auto", *DELIMITERS], source),
    ]


TOOLS = [
    Tool("csv-studio", "CSV Studio", None, fields(), "Open in studio"),
    Tool("csv-cleaner", "CSV Cleaner", None, fields(), "Open in cleaner"),
    Tool("csv-analyzer", "CSV Analyzer", None, [*fields(), HEADER], "Profile columns"),
    Tool("csv-missing", "Missing Value Analyzer", None, [*fields(), HEADER], "Analyze missing values"),
    Tool("csv-validator", "CSV Validator", None, [*fields(), HEADER], "Validate CSV"),
]
for slug, name, source, target in [
    ("tsv-to-csv", "TSV to CSV", "Tab", "Comma"),
    ("csv-to-tsv", "CSV to TSV", "Comma", "Tab"),
    ("csv-delimiter-converter", "CSV Delimiter Converter", "Auto", "Semicolon"),
]:
    TOOLS.append(Tool(slug, name, None, [
        *fields(source, SAMPLE.replace(",", "\t") if source == "Tab" else SAMPLE),
        choice("output", "Output delimiter", DELIMITERS, target),
    ], "Convert and download"))
