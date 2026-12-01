"""Edit, inspect, compose and export image files locally."""

from . import compose, effects, frames

GROUP = "Images"
TOOLS = [*compose.TOOLS, *effects.TOOLS, *frames.TOOLS]
