"""Audio inspection, signal analysis, editing and export."""

import io
import math
import re
import wave

import numpy as np
from PIL import Image, ImageDraw

from pdfer.developer.model import Download, Tool, choice, data_uri, field_spec as field, table, upload

from .engine import MAX_OUTPUT, Job, clip, number_string as num, require_audio, require_video, tempos

AUDIO = upload("Audio or video file", accept="audio/*,video/*")
CLIP = [
    field("start", "Start (seconds)", "number", 0),
    field("end", "End (seconds; empty uses the end of the file)", "number"),
]
GAIN = field("gain", "Gain (dB)", "number", 0)
FADES = [
    field("fadein", "Fade in (seconds)", "number", 0.25),
    field("fadeout", "Fade out (seconds)", "number", 0.25),
]
SAMPLE = field("rate", "Sample rate (Hz; empty keeps the original)", "number")
WAV_FORMAT = choice("depth", "WAV sample format", ["16-bit PCM", "24-bit PCM", "32-bit PCM", "32-bit float"])
WAV_CODECS = {
    "16-bit PCM": "pcm_s16le",
    "24-bit PCM": "pcm_s24le",
    "32-bit PCM": "pcm_s32le",
    "32-bit float": "pcm_f32le",
}
DARK = (20, 29, 41)
INK = (71, 208, 181)
MUTED = (163, 185, 201)


def image_bytes(im):
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


def waveform(job, info, width=1000, height=280):
    # Summarize variable-sized PCM windows before crossing the process boundary.
    # This retains transient peaks without storing the entire decoded recording.
    rate = info.sample_rate or 44100
    per = max(1, math.ceil(info.duration * rate / width))
    log = job.directory / "wave-peaks.txt"
    filters = f"asetnsamples=n={per}:p=0,astats=metadata=1:reset=1,ametadata=mode=print:key=lavfi.astats.Overall.Peak_level:file=wave-peaks.txt"
    job.call([*job.input(), "-map", "0:a:0", "-af", filters, "-f", "null", "-"])
    vals = []
    if log.exists():
        for line in log.read_text(errors="replace").splitlines():
            if line.startswith("lavfi.astats.Overall.Peak_level="):
                try:
                    vals.append(min(1, 10 ** (float(line.split("=", 1)[1]) / 20)))
                except (ValueError, OverflowError):
                    vals.append(0)
    if not vals:
        raise ValueError("No audio samples were found.")
    im = Image.new("RGB", (width, height), DARK)
    draw = ImageDraw.Draw(im)
    top, bottom = 8, height - 22
    center = (top + bottom) // 2
    scale = (bottom - top) * 0.48
    draw.line((0, center, width, center), fill=(66, 85, 103))
    for x in range(width):
        a = x * len(vals) // width
        b = min(len(vals), max(a + 1, (x + 1) * len(vals) // width))
        magnitude = max(vals[a:b], default=0)
        if math.isfinite(magnitude):
            draw.line((x, center - round(magnitude * scale), x, center + round(magnitude * scale)), fill=INK)
    for i in range(5):
        x = round(i * (width - 1) / 4)
        label = f"{info.duration * i / 4:.2f}s"
        draw.text((max(0, min(x - 10, width - draw.textlength(label) - 2)), height - 16), label, fill=MUTED)
    return image_bytes(im)


def inspect_audio(v, only_wave=False):
    with Job([v.file()]) as job:
        meta = job.probe()
        require_audio(meta)
        width = v.number("width", 240, 2400, integer=True) if only_wave else 900
        height = v.number("height", 100, 900, integer=True) if only_wave else 220
        picture = waveform(job, meta, width, height)
        if only_wave:
            return Download("waveform.png", picture, "image/png")
        rows = [
            ("Container", meta.format),
            ("Codec", meta.audio),
            ("Duration (s)", round(meta.duration, 3)),
            ("Sample rate (Hz)", meta.sample_rate),
            ("Channels", meta.channels or "Unknown"),
        ]
        rows.extend((key, value) for key, value in meta.tags.items())
        return {**table(["Property", "Value"], rows), "image": data_uri("image/png", picture)}


def spectrogram(v):
    with Job([v.file()]) as job:
        info = job.probe()
        require_audio(info)
        start = v.number("start", 0, info.duration)
        length = min(v.number("window", 0.05, 120), info.duration - start)
        if length <= 0:
            raise ValueError("Start before the end of the file.")
        rate = min(48000, info.sample_rate or 44100)
        raw = job.call(
            [
                *job.input(start=start),
                "-map",
                "0:a:0",
                "-t",
                num(length),
                "-ac",
                "1",
                "-ar",
                str(rate),
                "-c:a",
                "pcm_f32le",
                "-f",
                "f32le",
                "pipe:1",
            ]
        ).stdout
        samples = np.frombuffer(raw, dtype="<f4")
        if not samples.size:
            raise ValueError("No audio samples in this interval.")
        nfft = 2048
        hop = max(128, math.ceil(max(0, len(samples) - nfft) / 900))
        if len(samples) < nfft:
            samples = np.pad(samples, (0, nfft - len(samples)))
        frames = np.lib.stride_tricks.sliding_window_view(samples, nfft)[::hop]
        spectrum = np.abs(np.fft.rfft(frames * np.hanning(nfft), axis=1)) ** 2
        freqs = np.fft.rfftfreq(nfft, 1 / rate)
        profile = spectrum.mean(axis=0)
        low = max(1, int(20 * nfft / rate))
        peak = int(np.argmax(profile[low:]) + low)
        # Quadratic interpolation around the strongest non-DC Fourier bin.
        best = float(peak)
        if 0 < peak < len(profile) - 1:
            a, b, c = np.log(np.maximum(profile[peak - 1 : peak + 2], 1e-24))
            den = a - 2 * b + c
            if abs(den) > 1e-12:
                best += float(np.clip(0.5 * (a - c) / den, -0.5, 0.5))
        dominant = f"{best * rate / nfft:.1f} Hz" if profile[peak] > 1e-9 else "Silence"
        width, height = 900, 360
        grid = (
            np.geomspace(max(20, freqs[1]), rate / 2, height)
            if v.text("scale") == "Logarithmic"
            else np.linspace(0, rate / 2, height)
        )
        indices = np.minimum(len(freqs) - 1, np.searchsorted(freqs, grid))
        values = spectrum[:, indices].T[::-1]
        db = 10 * np.log10(np.maximum(values, 1e-24))
        db = np.clip((db - max(float(db.max()), -75) + 72) / 72, 0, 1)
        colors = np.array(
            [[16, 24, 40], [35, 56, 99], [41, 121, 147], [89, 184, 146], [251, 226, 108]], dtype=float
        )
        palette = np.stack(
            [
                np.interp(np.linspace(0, 1, 256), np.linspace(0, 1, len(colors)), colors[:, k])
                for k in range(3)
            ],
            axis=1,
        ).astype("uint8")
        plot = Image.fromarray(palette[(db * 255).astype("uint8")]).resize((width, height))
        im = Image.new("RGB", (width + 65, height + 28), DARK)
        im.paste(plot, (60, 0))
        draw = ImageDraw.Draw(im)
        for i in range(5):
            y = round(i * (height - 1) / 4)
            draw.text((2, max(0, min(height - 13, y - 5))), f"{grid[height - y - 1]:.0f} Hz", fill=MUTED)
            x = 60 + i * width / 4
            draw.text((min(x, width + 12), height + 5), f"{start + i * length / 4:.1f}s", fill=MUTED)
        out = image_bytes(im)
        if v.text("output") == "PNG":
            return Download("spectrogram.png", out, "image/png")
        return {
            "text": "Dominant frequency: " + dominant,
            **table(
                ["Start (s)", "Analyzed seconds", "FFT size", "Sample rate"],
                [[start, round(length, 3), nfft, rate]],
            ),
            "image": data_uri("image/png", out),
        }


def fades(v, length):
    before = min(length, v.number("fadein", 0, 3600)) if v.text("fadein") else 0
    after = min(length, v.number("fadeout", 0, 3600)) if v.text("fadeout") else 0
    curve = {"Linear": "tri", "Smooth": "qsin", "Exponential": "exp"}.get(v.text("curve"), "tri")
    result = []
    if before:
        result.append(f"afade=t=in:st=0:d={num(before)}:curve={curve}")
    if after:
        result.append(f"afade=t=out:st={num(length - after)}:d={num(after)}:curve={curve}")
    return result


def cut_silence(job, args, filters, v, info):
    threshold = v.number("threshold", -90, -5)
    minimum = v.number("minimum", 0.03, 30)
    keep = v.number("keep", 0, minimum)
    rate, channels = info.sample_rate or 44100, info.channels or 2
    raw = job.produce(
        [
            *args,
            "-map",
            "0:a:0",
            "-af",
            ",".join(filters),
            "-ar",
            str(rate),
            "-ac",
            str(channels),
            "-c:a",
            "pcm_s16le",
            "-f",
            "s16le",
        ],
        "pcm",
    )
    pcm = np.frombuffer(raw, dtype="<i2").reshape(-1, channels)
    block = max(1, round(rate * 0.01))
    groups, tail = divmod(len(pcm), block)
    amplitude = 32767 * 10 ** (threshold / 20)
    windows = pcm[: groups * block].reshape(groups, block, channels)
    silent = (windows.max(axis=(1, 2)) <= amplitude) & (windows.min(axis=(1, 2)) >= -amplitude)
    if tail:
        end = pcm[-tail:]
        silent = np.append(silent, end.max() <= amplitude and end.min() >= -amplitude)
    if silent.all():
        raise ValueError("No audio exceeds the selected silence threshold.")
    boundaries = np.flatnonzero(np.diff(np.r_[False, silent, False])).reshape(-1, 2)
    out = io.BytesIO()
    with wave.open(out, "wb") as dest:
        dest.setnchannels(channels)
        dest.setsampwidth(2)
        dest.setframerate(rate)
        offset = 0
        for first, last in boundaries:
            start, stop = int(first) * block, min(int(last) * block, len(pcm))
            if stop - start < minimum * rate and start and stop < len(pcm):
                continue
            retained = min(stop - start, round(keep * rate))
            left = 0 if start == 0 else retained if stop == len(pcm) else retained // 2
            right = retained - left
            dest.writeframesraw(pcm[offset : start + left].tobytes())
            offset = stop - right
        dest.writeframesraw(pcm[offset:].tobytes())
    return Download("silence-trimmed.wav", out.getvalue(), "audio/wav")


def transform(v, mode):
    with Job([v.file()]) as job:
        info = job.probe()
        require_audio(info)
        if mode == "extract":
            require_video(info)
        start, length = clip(v, info)
        args = job.input(start=start) if start else job.input()
        rate = info.sample_rate or 44100
        filters = [f"atrim=duration={num(length)}", "asetpts=PTS-STARTPTS"]
        if mode in ("volume", "fade", "extract"):
            if mode == "volume":
                filters.append("volume=" + num(v.number("gain", -90, 30)) + "dB")
            filters.extend(fades(v, length))
        elif mode in ("speed", "tempo", "pitch"):
            factor = (
                2 ** (v.number("semitones", -24, 24) / 12) if mode == "pitch" else v.number("factor", 0.25, 4)
            )
            if mode in ("speed", "pitch"):
                filters.extend([f"asetrate={round(rate * factor)}", f"aresample={rate}"])
            if mode == "tempo":
                filters.extend(tempos(factor))
            if mode == "pitch":
                filters.extend([*tempos(1 / factor), "apad", f"atrim=duration={num(length)}"])
        elif mode == "reverse":
            if length * rate * max(info.channels, 2) * 4 > 190_000_000:
                raise ValueError("Reverse a shorter interval to fit decoded audio in memory.")
            filters.append("areverse")
        elif mode == "normalize":
            peak = job.call(
                [*args, "-map", "0:a:0", "-af", ",".join([*filters, "astats=reset=0"]), "-f", "null", "-"],
                log="info",
            )
            values = re.findall(rb"Peak level dB:\s*(-?[\d.]+|-inf)", peak.stderr)
            if not values:
                raise ValueError("Could not measure the recording’s peak.")
            measured = float(values[-1])
            target = v.number("target", -30, 0)
            if math.isfinite(measured):
                filters.append("volume=" + num(target - measured) + "dB")
        elif mode == "silence":
            return cut_silence(job, args, filters, v, info)
        elif mode == "channels":
            action = v.text("channels")
            if action == "Mix to mono":
                filters.append("aformat=channel_layouts=mono")
            elif action == "Duplicate mono to stereo":
                filters.extend(["aformat=channel_layouts=mono", "pan=stereo|c0=c0|c1=c0"])
            else:
                if info.channels == 1:
                    raise ValueError("Choose a file with two channels for this operation.")
                filters.extend(
                    [
                        "aformat=channel_layouts=stereo",
                        {
                            "Swap left and right": "pan=stereo|c0=c1|c1=c0",
                            "Left channel only": "pan=mono|c0=c0",
                            "Right channel only": "pan=mono|c0=c1",
                        }[action],
                    ]
                )
        out_rate = v.number("rate", 8000, 192000, integer=True) if v.text("rate") else rate
        codec = WAV_CODECS.get(v.text("depth"), "pcm_s16le")
        return job.render(
            [*args, "-map", "0:a:0", "-vn", "-af", ",".join(filters), "-ar", str(out_rate), "-c:a", codec],
            "wav",
            mode,
        )


def join(v):
    if not 2 <= len(v.files) <= 24:
        raise ValueError("Choose between 2 and 24 audio files in playback order.")
    with Job(v.files) as job:
        rate = v.number("rate", 8000, 96000, integer=True)
        channels = v.text("layout").lower()
        transition = v.text("transition")
        seconds = v.number("seconds", 0, 30)
        args = []
        graph = []
        durations = []
        for index, _ in enumerate(v.files):
            info = job.probe(index)
            require_audio(info)
            durations.append(info.duration)
            args.extend(job.input(index))
            base = f"[{index}:a:0]aresample={rate},aformat=sample_fmts=fltp:channel_layouts={channels},asetpts=PTS-STARTPTS"
            if transition == "Gap" and index and seconds:
                base += f",adelay={round(seconds * 1000)}:all=1"
            graph.append(base + f"[a{index}]")
        cross = transition == "Crossfade" and seconds > 0
        if cross and seconds >= min(durations):
            raise ValueError("Use a crossfade shorter than every input.")
        output_length = sum(durations) + (len(durations) - 1) * (
            seconds if transition == "Gap" else -seconds if cross else 0
        )
        if output_length * rate * (2 if channels == "stereo" else 1) * 2 >= MAX_OUTPUT:
            raise ValueError(
                "The joined WAV would exceed 128 MiB. Choose a lower sample rate or fewer files."
            )
        if cross:
            prev = "a0"
            for i in range(1, len(durations)):
                label = f"mix{i}"
                graph.append(f"[{prev}][a{i}]acrossfade=d={num(seconds)}:c1=qsin:c2=qsin[{label}]")
                prev = label
        else:
            prev = "joined"
            graph.append(
                "".join(f"[a{i}]" for i in range(len(durations)))
                + f"concat=n={len(durations)}:v=0:a=1[joined]"
            )
        return job.render(
            [*args, "-filter_complex", ";".join(graph), "-map", f"[{prev}]", "-c:a", "pcm_s16le"],
            "wav",
            "joined",
        )


def audio_tool(slug, title, mode, extra=(), hint=""):
    return Tool(slug, title, lambda v: transform(v, mode), [AUDIO, *CLIP, *extra], "Create WAV", hint)


TOOLS = [
    Tool("audio-inspector", "Audio Inspector", inspect_audio, [AUDIO], "Inspect audio"),
    Tool(
        "audio-waveform",
        "Waveform Viewer",
        lambda v: inspect_audio(v, True),
        [
            AUDIO,
            field("width", "Image width", "number", 1000),
            field("height", "Image height", "number", 280),
        ],
        "Create waveform PNG",
    ),
    Tool(
        "audio-spectrogram",
        "Audio Spectrogram",
        spectrogram,
        [
            AUDIO,
            field("start", "Start (seconds)", "number", 0),
            field("window", "Analysis window (seconds)", "number", 15),
            choice("scale", "Frequency axis", ["Logarithmic", "Linear"]),
            choice("output", "Output", ["Inspect", "PNG"]),
        ],
        "Analyze spectrum",
    ),
    audio_tool("audio-trimmer", "Audio Trimmer", "trim"),
    audio_tool(
        "extract-audio",
        "Extract Audio from Video",
        "extract",
        [
            field("fadein", "Fade in (seconds)", "number", 0),
            field("fadeout", "Fade out (seconds)", "number", 0),
        ],
    ),
    audio_tool(
        "audio-volume",
        "Change Audio Volume",
        "volume",
        [
            GAIN,
            field("fadein", "Fade in (seconds)", "number", 0),
            field("fadeout", "Fade out (seconds)", "number", 0),
        ],
    ),
    audio_tool(
        "audio-fade",
        "Audio Fade In / Out",
        "fade",
        [*FADES, choice("curve", "Fade curve", ["Smooth", "Linear", "Exponential"])],
    ),
    audio_tool(
        "audio-speed",
        "Change Audio Speed",
        "speed",
        [field("factor", "Speed multiplier", "number", 1.25)],
        "Pitch changes with speed.",
    ),
    audio_tool(
        "audio-tempo",
        "Change Tempo (Keep Pitch)",
        "tempo",
        [field("factor", "Tempo multiplier", "number", 1.25)],
    ),
    audio_tool("audio-pitch", "Pitch Shifter", "pitch", [field("semitones", "Semitone shift", "number", 2)]),
    audio_tool("reverse-audio", "Reverse Audio", "reverse"),
    audio_tool(
        "normalize-audio",
        "Normalize Audio",
        "normalize",
        [field("target", "Target sample peak (dBFS)", "number", -1)],
    ),
    audio_tool(
        "remove-silence",
        "Remove Silence",
        "silence",
        [
            field("threshold", "Silence threshold (dBFS)", "number", -45),
            field("minimum", "Minimum pause (seconds)", "number", 0.4),
            field("keep", "Silence to retain (seconds)", "number", 0.05),
        ],
    ),
    audio_tool(
        "stereo-to-mono",
        "Stereo ↔ Mono",
        "channels",
        [
            choice(
                "channels",
                "Channel operation",
                [
                    "Mix to mono",
                    "Duplicate mono to stereo",
                    "Swap left and right",
                    "Left channel only",
                    "Right channel only",
                ],
            )
        ],
    ),
    audio_tool("audio-converter", "Audio to WAV Converter", "converted", [SAMPLE, WAV_FORMAT]),
    Tool(
        "audio-joiner",
        "Audio Joiner",
        join,
        [
            upload("Audio files in playback order", multiple=True, accept="audio/*,video/*"),
            field("rate", "Sample rate (Hz)", "number", 44100),
            choice("layout", "Output channels", ["Stereo", "Mono"]),
            choice("transition", "Between files", ["Join", "Gap", "Crossfade"]),
            field("seconds", "Gap or crossfade (seconds)", "number", 0.25),
        ],
        "Join audio",
    ),
]
