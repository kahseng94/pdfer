"""Binary inspection and comparison run locally and read files in slices."""

from pdfer.developer.model import Tool, upload

GROUP = "Files"
TOOLS = [
    Tool("file-inspector", "File Inspector", None, [upload("File to inspect")], "Inspect file"),
    Tool("file-compare", "File Compare", None, [
        upload("First file", key="left"), upload("Second file", key="right")
    ], "Compare bytes"),
]
