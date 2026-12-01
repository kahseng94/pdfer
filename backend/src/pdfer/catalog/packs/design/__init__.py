"""Artwork, CSS generators, typography and design inspection."""

from . import backgrounds, css, inspect, scales, svg

GROUP = "Design"
TOOLS = [*backgrounds.TOOLS, *css.TOOLS, *inspect.TOOLS, *scales.TOOLS, *svg.TOOLS]
