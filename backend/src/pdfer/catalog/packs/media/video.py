"""Video editing and frame exports, plus GIF frame assembly and extraction."""

import io
import json
import math
import re
from zipfile import ZIP_STORED, ZipFile

from PIL import Image, ImageDraw, ImageOps, UnidentifiedImageError

from pdfer.developer.model import Download, Tool, choice, data_uri, field_spec as field, table, upload

from .audio import CLIP
from .engine import MAX_OUTPUT, Job, clip, number_string as num, require_video, tempos

VIDEO = upload("Video", accept="video/*")
FORMAT = choice("format", "Output container", ["MP4", "WebM"])
DIRECTIONS = {
    "Clockwise 90°": "transpose=clock",
    "Counterclockwise 90°": "transpose=cclock",
    "Rotate 180°": "hflip,vflip",
    "Mirror horizontally": "hflip",
    "Flip vertically": "vflip",
}


def video_args(v, bitrate=None):
    webm = v.text("format") == "WebM"
    if webm:
        args = [
            "-c:v",
            "libvpx-vp9",
            "-deadline",
            "realtime",
            "-cpu-used",
            "6",
            "-row-mt",
            "1",
            "-b:v",
            f"{bitrate}k" if bitrate else "0",
            "-crf",
            "32",
        ]
        sound = ["-c:a", "libopus", "-b:a", "96k"]
    else:
        args = ["-c:v", "libx264", "-preset", "veryfast"] + (
            ["-b:v", f"{bitrate}k"] if bitrate else ["-crf", "22"]
        )
        sound = ["-c:a", "aac", "-b:a", "128k"]
    return args, sound, "webm" if webm else "mp4"


def segment_input(job, start, length):
    args = job.input(start=start) if start else job.input()
    return [*args[:-2], "-t", num(length), *args[-2:]]


def transcode(v, mode):
    with Job([v.file()]) as job:
        meta = job.probe()
        require_video(meta)
        start, length = clip(v, meta)
        args = segment_input(job, start, length)
        filters = [
            "scale=w='max(2,trunc(min(7680,iw*if(gt(sar,0),sar,1))/2)*2)':h='max(2,trunc(ih/2)*2)'",
            "setsar=1",
        ]
        audio = []
        bitrate = None
        if mode == "crop":
            ratio = {
                "Square (1:1)": 1,
                "Portrait (9:16)": 9 / 16,
                "Landscape (16:9)": 16 / 9,
                "Portrait (4:5)": 4 / 5,
                "Classic (4:3)": 4 / 3,
            }[v.text("ratio")]
            x, y = v.number("x", 0, 100) / 100, v.number("y", 0, 100) / 100
            filters.append(
                f"crop=w='max(2,trunc(min(iw,ih*{num(ratio)})/2)*2)':h='max(2,trunc(min(ih,iw/{num(ratio)})/2)*2)':x='(iw-ow)*{num(x)}':y='(ih-oh)*{num(y)}'"
            )
        elif mode == "compress":
            side = v.number("side", 32, 4096, integer=True)
            bitrate = v.number("bitrate", 64, 30000, integer=True)
            filters.append(
                f"scale=w='min(iw,{side})':h='min(ih,{side})':force_original_aspect_ratio=decrease:force_divisible_by=2"
            )
        elif mode == "resize":
            width = v.number("width", 2, 4096, integer=True) // 2 * 2
            height = v.number("height", 2, 4096, integer=True) // 2 * 2
            fit = v.text("fit")
            if fit == "Fit inside":
                filters.append(
                    f"scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2"
                )
            elif fit == "Fill and crop":
                filters.extend(
                    [
                        f"scale={width}:{height}:force_original_aspect_ratio=increase:force_divisible_by=2",
                        f"crop={width}:{height}",
                    ]
                )
            else:
                filters.append(f"scale={width}:{height}")
        elif mode == "turn":
            filters.append(DIRECTIONS[v.text("turn")])
        elif mode == "speed":
            factor = v.number("factor", 0.25, 4)
            filters.append("setpts=(PTS-STARTPTS)/" + num(factor))
            audio = tempos(factor)
        filters += ["setsar=1", "format=yuv420p"]
        video, sound, suffix = video_args(v, bitrate)
        args += ["-map", "0:V:0", "-vf", ",".join(filters), *video]
        if mode == "muted" or not meta.audio:
            args += ["-an"]
        else:
            args += ["-map", "0:a:0", *sound]
            if audio:
                args += ["-af", ",".join(audio)]
        args += ["-map_metadata", "-1", "-metadata:s:v:0", "rotate=0"]
        if suffix == "mp4":
            args += ["-movflags", "+faststart"]
        return job.render(args, suffix, mode)


def frame(job, meta, moment, width, fmt):
    if moment < 0 or moment >= meta.duration:
        raise ValueError("Frame times must be within the video duration.")
    # Last-frame presentation time precedes the container end.
    seek = min(moment, max(0, meta.duration - 1 / (meta.fps or 25)))
    return job.produce(
        [
            *job.input(start=seek),
            "-map",
            "0:V:0",
            "-frames:v",
            "1",
            "-an",
            "-vf",
            f"scale=w='min(iw,{width})':h=-1:flags=lanczos",
            "-c:v",
            "png" if fmt == "png" else "mjpeg",
            *(["-q:v", "2"] if fmt == "jpg" else []),
            "-f",
            "image2",
            "-update",
            "1",
        ],
        fmt,
    )


def inspect_video(v):
    with Job([v.file()]) as job:
        meta = job.probe()
        require_video(meta)
        data = frame(job, meta, min(meta.duration * 0.15, 4), 640, "jpg")
        return {
            **table(
                ["Property", "Value"],
                [
                    ("Container", meta.format),
                    ("Video codec", meta.video),
                    ("Audio codec", meta.audio or "None"),
                    ("Duration (s)", round(meta.duration, 3)),
                    ("Display dimensions", f"{meta.width} × {meta.height}"),
                    ("Frame rate", meta.fps or "Variable / unknown"),
                    *list(meta.tags.items()),
                ],
            ),
            "image": data_uri("image/jpeg", data),
        }


def extract_frames(v):
    with Job([v.file()]) as job:
        meta = job.probe()
        require_video(meta)
        width = v.number("width", 16, 4096, integer=True)
        fmt = "jpg" if v.text("format") == "JPEG" else "png"
        if v.text("mode") == "Timestamps":
            try:
                times = [float(n) for n in re.split(r"[\s,]+", v.text("times").strip()) if n]
            except ValueError:
                raise ValueError("Enter timestamps in seconds, separated by commas.") from None
            if any(not math.isfinite(n) or not 0 <= n < meta.duration for n in times):
                raise ValueError("Each requested time must be inside this video.")
        else:
            start, length = clip(v, meta)
            step = v.number("interval", 0.02, 3600)
            count = math.ceil(length / step)
            if count > 120:
                raise ValueError("Choose a larger interval for at most 120 frames per export.")
            times = [start + i * step for i in range(count) if start + i * step < start + length]
        if not 1 <= len(times) <= 120:
            raise ValueError("Select between 1 and 120 frame times.")
        if len(times) == 1:
            return Download(
                f"frame-{num(times[0])}s.{fmt}",
                frame(job, meta, times[0], width, fmt),
                "image/png" if fmt == "png" else "image/jpeg",
            )
        out = io.BytesIO()
        with ZipFile(out, "w", ZIP_STORED) as archive:
            for n, t in enumerate(times, 1):
                data = frame(job, meta, t, width, fmt)
                if out.tell() + len(data) > MAX_OUTPUT:
                    raise ValueError("The frame ZIP exceeds 128 MiB. Select fewer or smaller frames.")
                archive.writestr(f"frame-{n:03}-{num(t)}s.{fmt}", data)
        return Download("video-frames.zip", out.getvalue(), "application/zip")


def thumbnails(v):
    with Job([v.file()]) as job:
        meta = job.probe()
        require_video(meta)
        count = v.number("count", 1, 48, integer=True)
        cols = min(count, v.number("columns", 1, 10, integer=True))
        tile = v.number("width", 80, 500, integer=True)
        h = round(tile * 9 / 16)
        gap = 8
        caption = 19
        im = Image.new(
            "RGB",
            (cols * (tile + gap) + gap, math.ceil(count / cols) * (h + caption + gap) + gap),
            (24, 29, 34),
        )
        draw = ImageDraw.Draw(im)
        for i in range(count):
            t = meta.duration * (i + 0.5) / count
            with Image.open(io.BytesIO(frame(job, meta, t, tile, "jpg"))) as pic:
                thumb = ImageOps.contain(pic, (tile, h), Image.Resampling.LANCZOS)
                x = gap + (i % cols) * (tile + gap)
                y = gap + (i // cols) * (h + caption + gap)
                im.paste(thumb, (x + (tile - thumb.width) // 2, y + (h - thumb.height) // 2))
                draw.text((x + 2, y + h + 2), f"{int(t // 60):02}:{t % 60:05.2f}", fill="white")
        out = io.BytesIO()
        im.save(out, "PNG")
        return Download("video-thumbnails.png", out.getvalue(), "image/png")


def gif_video(v):
    with Job([v.file()]) as job:
        m = job.probe()
        require_video(m)
        start = v.number("start", 0, m.duration)
        duration = min(v.number("length", 0.05, 45), m.duration - start)
        fps = v.number("fps", 1, 30, integer=True)
        width = min(m.width, v.number("width", 16, 1280, integer=True))
        if duration <= 0:
            raise ValueError("Start before the end of the video.")
        if width * width * m.height / max(1, m.width) * fps * duration > 95000000:
            raise ValueError("Reduce the GIF width, duration or frame rate.")
        base = f"[0:V:0]fps={fps},scale={width}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[palette];[b][palette]paletteuse=dither=sierra2_4a[out]"
        return job.render(
            [
                *segment_input(job, start, duration),
                "-filter_complex",
                base,
                "-map",
                "[out]",
                "-an",
                "-loop",
                "0",
            ],
            "gif",
            "video-clip",
        )


def gif_frames(v):
    buf = io.BytesIO()
    timings = []
    try:
        with Image.open(io.BytesIO(v.file().content)) as gif, ZipFile(buf, "w", ZIP_STORED) as archive:
            if gif.format != "GIF":
                raise ValueError("Choose a GIF image.")
            if gif.width * gif.height > 20000000:
                raise ValueError("GIF canvas exceeds 20 megapixels.")
            loop = gif.info.get("loop")
            for n in range(1001):
                try:
                    gif.seek(n)
                except EOFError:
                    break
                if n == 1000 or (n + 1) * gif.width * gif.height > 180000000:
                    raise ValueError("Use a GIF of at most 1,000 frames and 180 megapixels total.")
                output = io.BytesIO()
                gif.convert("RGBA").save(output, "PNG")
                name = f"frame-{n + 1:04}.png"
                if buf.tell() + output.tell() > MAX_OUTPUT:
                    raise ValueError("The frame ZIP exceeds 128 MiB.")
                archive.writestr(name, output.getvalue())
                timings.append({"file": name, "duration_ms": gif.info.get("duration", 0)})
            archive.writestr("timing.json", json.dumps({"loop": loop, "frames": timings}, indent=2))
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("Could not decode the GIF.") from exc
    return Download("gif-frames.zip", buf.getvalue(), "application/zip")


def gif_sequence(v):
    if not 2 <= len(v.files) <= 300:
        raise ValueError("Select 2–300 images in playback order.")
    frames = []
    size = None
    delay = v.number("delay", 20, 60000, integer=True)
    loop = v.number("loop", 0, 65535, integer=True)
    width = v.number("width", 16, 1920, integer=True)
    for file in v.files:
        try:
            with Image.open(io.BytesIO(file.content)) as original:
                if original.width * original.height > 24000000:
                    raise ValueError("Input image exceeds 24 megapixels.")
                picture = ImageOps.exif_transpose(original).convert("RGBA")
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
            raise ValueError(f"Could not decode {file.name} as an image.") from exc
        if size is None:
            w = min(width, picture.width)
            size = (w, max(1, round(w * picture.height / picture.width)))
            if size[1] > 4096 or len(v.files) * size[0] * size[1] > 70000000:
                raise ValueError("Use fewer frames or a smaller GIF width.")
        centered = ImageOps.contain(picture, size, Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", size)
        canvas.alpha_composite(centered, ((size[0] - centered.width) // 2, (size[1] - centered.height) // 2))
        image = canvas.convert("RGB").quantize(colors=255)
        image.paste(255, mask=canvas.getchannel("A").point(lambda alpha: 255 if alpha < 128 else 0))
        frames.append(image)
    out = io.BytesIO()
    frames[0].save(
        out,
        "GIF",
        save_all=True,
        append_images=frames[1:],
        duration=delay,
        loop=loop,
        transparency=255,
        disposal=2,
        optimize=False,
    )
    return Download("animation.gif", out.getvalue(), "image/gif")


def edit(slug, title, mode, fields=()):
    return Tool(slug, title, lambda v: transcode(v, mode), [VIDEO, *CLIP, *fields, FORMAT], "Export video")


TOOLS = [
    Tool(
        "gif-frames",
        "GIF Frame Extractor",
        gif_frames,
        [upload("Animated GIF", accept="image/gif")],
        "Extract PNG frames",
    ),
    Tool(
        "gif-maker-media",
        "Images to GIF",
        gif_sequence,
        [
            upload("Images in playback order", multiple=True, accept="image/*"),
            field("delay", "Time per frame (ms)", "number", 200),
            field("loop", "Loop count (0 = forever)", "number", 0),
            field("width", "Maximum width", "number", 640),
        ],
        "Create animated GIF",
    ),
    Tool("video-inspector", "Video Metadata", inspect_video, [VIDEO], "Inspect video"),
    Tool(
        "video-frames",
        "Video Frame Extractor",
        extract_frames,
        [
            VIDEO,
            choice("mode", "Selection", ["Timestamps", "Intervals"]),
            field("times", "Frame times (seconds)", default="0"),
            *CLIP,
            field("interval", "Interval (seconds)", "number", 1),
            field("width", "Maximum width", "number", 1280),
            choice("format", "Image format", ["PNG", "JPEG"]),
        ],
        "Save frames",
    ),
    Tool(
        "video-thumbnails",
        "Video Thumbnails",
        thumbnails,
        [
            VIDEO,
            field("count", "Number of thumbnails", "number", 9),
            field("columns", "Columns", "number", 3),
            field("width", "Tile width", "number", 240),
        ],
        "Build thumbnail sheet",
    ),
    Tool(
        "video-to-gif",
        "Video to GIF",
        gif_video,
        [
            VIDEO,
            field("start", "Start (seconds)", "number", 0),
            field("length", "Clip length (seconds)", "number", 3),
            field("fps", "Frames per second", "number", 12),
            field("width", "Maximum width", "number", 480),
        ],
        "Create GIF",
    ),
    edit("video-trim", "Trim Video", "trimmed"),
    edit(
        "video-crop",
        "Crop Video",
        "crop",
        [
            choice(
                "ratio",
                "Crop ratio",
                ["Square (1:1)", "Portrait (9:16)", "Landscape (16:9)", "Portrait (4:5)", "Classic (4:3)"],
            ),
            field("x", "Horizontal anchor (0–100%)", "number", 50),
            field("y", "Vertical anchor (0–100%)", "number", 50),
        ],
    ),
    edit(
        "video-compress",
        "Compress Video",
        "compress",
        [
            field("bitrate", "Video bitrate (kbps)", "number", 1000),
            field("side", "Maximum long edge", "number", 1280),
        ],
    ),
    edit(
        "video-resize",
        "Resize Video",
        "resize",
        [
            field("width", "Output width", "number", 640),
            field("height", "Output height", "number", 360),
            choice("fit", "Fit", ["Fit inside", "Fill and crop", "Stretch"]),
        ],
    ),
    edit("mute-video", "Remove Audio from Video", "muted"),
    edit("video-rotate", "Rotate / Flip Video", "turn", [choice("turn", "Transform", list(DIRECTIONS))]),
    edit("video-speed", "Change Video Speed", "speed", [field("factor", "Speed multiplier", "number", 1.5)]),
    edit("video-converter", "Video Converter (WebM / MP4)", "converted"),
]
