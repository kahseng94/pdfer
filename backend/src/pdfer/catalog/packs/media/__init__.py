"""Local media editing and capture tools."""

from pdfer.developer.model import Tool

from . import audio, signals, video

GROUP = "Media"
TOOLS = [
    *audio.TOOLS,
    *signals.TOOLS,
    *video.TOOLS,
    Tool("webcam-photo", "Webcam Photo", None, [], "Take photo"),
    Tool("screen-recorder", "Screen Recorder", None, [], "Record screen"),
    Tool("webcam-recorder", "Webcam Recorder", None, [], "Record video"),
    Tool("voice-recorder", "Voice Recorder", None, [], "Record audio"),
]
