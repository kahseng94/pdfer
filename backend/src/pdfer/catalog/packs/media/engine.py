"""FFmpeg jobs use a private temporary directory, explicit input streams and bounded outputs."""

from __future__ import annotations

import math
import os
import re
import subprocess
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

import imageio_ffmpeg

from pdfer.developer.model import Download, FileInput

MAX_OUTPUT = 128 * 1024 * 1024
MAX_DURATION = 3 * 3600
DEMUXERS = ",".join(
    (
        "mov",
        "mp4",
        "m4a",
        "3gp",
        "3g2",
        "mj2",
        "matroska",
        "webm",
        "avi",
        "asf",
        "mpeg",
        "mpegvideo",
        "mpegts",
        "flv",
        "ogg",
        "mp3",
        "flac",
        "aac",
        "wav",
        "aiff",
        "caf",
        "ac3",
        "eac3",
        "amr",
        "au",
        "alac",
        "wv",
        "ape",
        "w64",
        "tta",
        "aif",
        "gif",
        "apng",
        "mjpeg",
        "h264",
        "hevc",
        "ivf",
        "m4v",
    )
)
MEDIA_TYPES = {
    "wav": "audio/wav",
    "mp4": "video/mp4",
    "webm": "video/webm",
    "gif": "image/gif",
    "png": "image/png",
    "jpg": "image/jpeg",
    "zip": "application/zip",
}


def seconds(stamp):
    hours, minutes, secs = stamp.split(":")
    return int(hours) * 3600 + int(minutes) * 60 + float(secs)


def number_string(value):
    return f"{value:.9f}".rstrip("0").rstrip(".") or "0"


def parse_channels(description):
    stereo = re.search(r"(?:Hz,\s*)([^,]+)", description)
    layout = stereo[1].strip() if stereo else ""
    known = {"mono": 1, "stereo": 2, "quad": 4, "hexagonal": 6, "octagonal": 8}
    if layout in known:
        return known[layout]
    match = re.match(r"(\d+)\.(\d+)", layout)
    if match:
        return int(match[1]) + int(match[2])
    match = re.match(r"(\d+) channels?", layout)
    return int(match[1]) if match else 0


@dataclass
class Info:
    format: str
    duration: float
    audio: str
    video: str
    sample_rate: int
    channels: int
    width: int
    height: int
    fps: float
    tags: dict[str, str]


class Job:
    def __init__(self, files: list[FileInput]):
        if not files:
            raise ValueError("Choose a media file first.")
        self._temp = tempfile.TemporaryDirectory(prefix="pdfer-media-")
        self.directory = Path(self._temp.name)
        self.files = files
        self.paths = []
        self.metadata = {}
        self.program = imageio_ffmpeg.get_ffmpeg_exe()
        self.deadline = time.monotonic() + 240
        try:
            for i, file in enumerate(files):
                suffix = Path(file.name).suffix.lower()
                if not re.fullmatch(r"\.[a-z0-9]{1,8}", suffix):
                    suffix = ".media"
                path = self.directory / f"source-{i}{suffix}"
                path.write_bytes(file.content)
                self.paths.append(path)
        except BaseException:
            self._temp.cleanup()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self._temp.cleanup()

    def input(self, i=0, start=None):
        args = ["-protocol_whitelist", "file,pipe", "-format_whitelist", DEMUXERS, "-threads", "2"]
        if start is not None:
            args += ["-ss", number_string(start)]
        return [*args, "-i", str(self.paths[i])]

    def call(self, args, *, allow_failure=False, log="error", timeout=180):
        timeout = min(timeout, self.deadline - time.monotonic())
        if timeout <= 0:
            raise ValueError("The media job exceeded its time budget. Select a shorter clip or fewer frames.")
        command = [
            self.program,
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            log,
            "-nostats",
            "-y",
            "-filter_threads",
            "1",
            "-filter_complex_threads",
            "1",
            *map(str, args),
        ]
        try:
            result = subprocess.run(
                command,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                cwd=self.directory,
                timeout=timeout,
                check=False,
            )
        except (subprocess.TimeoutExpired, OSError) as exc:
            raise ValueError("The media engine timed out or could not start. Try a shorter clip.") from exc
        if result.returncode and not allow_failure:
            lines = (
                result.stderr.decode(errors="replace").replace(str(self.directory) + os.sep, "").splitlines()
            )
            detail = next(
                (line.strip() for line in lines if line.strip()),
                "The input or selected settings are unsupported.",
            )
            raise ValueError("Media conversion failed. " + detail[:280])
        return result

    def probe(self, i=0):
        if i in self.metadata:
            return self.metadata[i]
        result = self.call(self.input(i), allow_failure=True, log="info", timeout=20)
        desc = result.stderr.decode("utf-8", "replace")
        container = re.search(r"^Input #0, (.+?), from ", desc, re.M)
        if not container:
            raise ValueError("The file does not have a supported audio or video container.")
        duration = re.search(r"Duration:\s*(\d+:\d+:\d+(?:\.\d+)?)", desc)
        stream_lines = [ln for ln in desc.splitlines() if re.match(r"\s*Stream #0:\d+", ln)]
        audio = next((line.split("Audio:", 1)[1].strip() for line in stream_lines if "Audio:" in line), "")
        video = next(
            (
                line.split("Video:", 1)[1].strip()
                for line in stream_lines
                if "Video:" in line and "attached pic" not in line
            ),
            "",
        )
        if not (audio or video):
            raise ValueError("The file contains no playable audio or video stream.")
        dims = re.search(r"(?<![\w])(\d{1,6})x(\d{1,6})(?=[\s,])", video)
        rate = re.search(r"(\d+) Hz", audio)
        fps = re.search(r"([\d.]+) fps", video)
        tags = {}
        before_stream = desc[container.end() :].split("Stream #", 1)[0]
        for line in before_stream.splitlines():
            field = re.match(r"^\s{4,}([\w .-]{1,64})\s*:\s*(.{1,500})$", line)
            if field:
                tags[field[1].strip()] = field[2].strip()
        width, height = (int(dims[1]), int(dims[2])) if dims else (0, 0)
        rotation = re.search(r"displaymatrix: rotation of (-?[\d.]+) degrees", desc)
        if rotation and round(float(rotation[1]) / 90) % 2:
            width, height = height, width
        if width * height > 36000000 or max(width, height) > 12000:
            raise ValueError("Use video frames of at most 36 megapixels and 12,000 pixels per side.")
        length = seconds(duration[1]) if duration else 0
        if not length:
            # MediaRecorder streams often omit the container duration. Stream-copy to
            # a null sink and use media timestamps, without decoding every frame.
            progress = self.call(
                [
                    *self.input(i),
                    "-map",
                    "0:V:0?",
                    "-map",
                    "0:a:0?",
                    "-c",
                    "copy",
                    "-progress",
                    "pipe:1",
                    "-f",
                    "null",
                    "-",
                ],
                timeout=35,
            )
            times = re.findall(rb"out_time_us=(\d+)", progress.stdout)
            length = int(times[-1]) / 1e6 if times else 0
        if not math.isfinite(length) or length <= 0:
            raise ValueError("The media duration could not be determined.")
        if length > MAX_DURATION:
            raise ValueError("Use a media file no longer than three hours.")
        info = Info(
            container[1],
            length,
            audio.split(" ", 1)[0].split(",", 1)[0],
            video.split(" ", 1)[0].split(",", 1)[0],
            int(rate[1]) if rate else 0,
            parse_channels(audio),
            width,
            height,
            float(fps[1]) if fps else 0,
            tags,
        )
        self.metadata[i] = info
        return info

    def render(self, args, suffix, label, *, timeout=180):
        return Download(
            label + "." + suffix, self.produce(args, suffix, timeout=timeout), MEDIA_TYPES[suffix]
        )

    def produce(self, args, suffix, *, timeout=180):
        path = self.directory / ("result." + suffix)
        self.call([*args, "-threads", "2", "-fs", str(MAX_OUTPUT + 65536), str(path)], timeout=timeout)
        if not path.exists() or not path.stat().st_size:
            raise ValueError("The selected interval produced no output.")
        if path.stat().st_size >= MAX_OUTPUT:
            raise ValueError("Output exceeds 128 MiB. Select a shorter clip or a smaller size.")
        return path.read_bytes()


def clip(v, info):
    start = v.number("start", 0, info.duration) if v.text("start") else 0.0
    end = v.number("end", 0, info.duration + 0.03) if v.text("end").strip() else info.duration
    end = min(end, info.duration)
    if start >= end:
        raise ValueError("End time must be after the start and within the media duration.")
    return start, end - start


def require_audio(info):
    if not info.audio:
        raise ValueError("Select a file with an audio track.")


def require_video(info):
    if not info.video or not info.width or not info.height:
        raise ValueError("Select a file with a video track.")


def tempos(factor):
    stages = []
    while factor < 0.5:
        stages.append("atempo=0.5")
        factor /= 0.5
    while factor > 2:
        stages.append("atempo=2")
        factor /= 2
    stages.append("atempo=" + number_string(factor))
    return stages
