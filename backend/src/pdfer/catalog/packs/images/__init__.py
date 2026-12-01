"""Edit, inspect, compose and export image files locally."""

from . import compose, effects, finishing, frames, workflows

GROUP = "Images"
TOOLS = [*compose.TOOLS, *effects.TOOLS, *frames.TOOLS, *finishing.TOOLS, *workflows.TOOLS]
