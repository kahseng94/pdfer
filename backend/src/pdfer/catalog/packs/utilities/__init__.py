"""Everyday unit conversion, finance, math, time and scannable codes."""

from . import calendar_tools, codes, daily_tools, everyday, finance, mathematics, units, word_numbers

GROUP = "Utilities"
TOOLS = [
    *daily_tools.TOOLS,
    *units.TOOLS,
    *finance.TOOLS,
    *mathematics.TOOLS,
    *word_numbers.TOOLS,
    *calendar_tools.TOOLS,
    *codes.TOOLS,
    *everyday.TOOLS,
]
