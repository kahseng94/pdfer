"""Live plain-text tools and Markdown workspaces."""

from pdfer.developer.model import Tool, area, choice, field_spec as field, upload

GROUP = "Text"
PLAIN = [area("Text"), upload("Or open a text file", accept=".txt,.md,.html,text/*")]
MARKDOWN = [area("Markdown source"), upload("Markdown document", accept=".md,.markdown,text/markdown,text/plain")]
YES_NO = ["Yes", "No"]
SORT = ["Alphabetical", "Natural", "Length"]
DIRECTION = choice("direction", "Direction", ["Ascending", "Descending"])
CASE = choice("case", "Case matching", ["Match case", "Ignore case"])
WPM = [field("reading", "Reading speed (words per minute)", "number", 225),
       field("speaking", "Speaking speed (words per minute)", "number", 150)]
TOOLS = [
    Tool("markdown-editor", "Markdown Editor", None, MARKDOWN, "Open editor"),
    Tool("markdown-preview", "Markdown Preview", None, MARKDOWN, "Open preview"),
    Tool("text-cleaner", "Text Cleaner", None, [*PLAIN, choice("trim", "Trim each line", YES_NO),
         choice("empty", "Remove blank lines", YES_NO), choice("dedupe", "Remove duplicate lines", YES_NO),
         CASE, choice("order", "Sort lines", ["Keep order", *SORT]), DIRECTION], "Clean text", live=True),
    Tool("text-analyzer", "Text Analyzer", None, [*PLAIN, *WPM], "Analyze text", live=True),
    Tool("character-counter", "Character Counter", None, PLAIN, "Count characters", live=True),
    Tool("reading-time", "Reading Time", None, [*PLAIN, *WPM], "Estimate time", live=True),
    Tool("remove-duplicate-lines", "Remove Duplicate Lines", None, [*PLAIN, CASE], "Deduplicate", live=True),
    Tool("sort-lines", "Sort Lines", None, [*PLAIN, choice("order", "Sort mode", SORT), DIRECTION, CASE], "Sort lines", live=True),
    Tool("remove-empty-lines", "Remove Empty Lines", None, PLAIN, "Remove blank lines", live=True),
    Tool("trim-whitespace", "Trim Whitespace", None, PLAIN, "Trim lines", live=True),
    Tool("strip-html-tags", "Strip HTML Tags", None, PLAIN, "Extract plain text", live=True),
    Tool("line-counter", "Line Counter", None, PLAIN, "Count lines", live=True),
]
for slug, name in [("extract-urls", "Extract URLs"), ("extract-emails", "Extract Emails"), ("extract-hashtags", "Extract Hashtags")]:
    TOOLS.append(Tool(slug, name, None, [*PLAIN, choice("duplicates", "Occurrences", ["Keep all", "Unique only"])],
                      "Extract matches", live=True))
