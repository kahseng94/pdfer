import io
import json
import subprocess
import wave
import zipfile

import imageio_ffmpeg
import numpy as np
import pytest
from PIL import Image
from fastapi.testclient import TestClient
from pdfer.api import app
from pdfer.catalog.packs import media
from pdfer.catalog.packs.media.engine import Job
from pdfer.developer.model import FileInput

TOOLS = {tool.slug: tool for tool in media.TOOLS}
CAPTURE = {"screen-recorder", "webcam-recorder", "voice-recorder", "webcam-photo"}


def wav(samples, rate=16000):
    s = np.asarray(samples)
    if s.ndim == 1:
        s = s[:, None]
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(s.shape[1])
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(np.rint(s * 32767).astype("<i2").tobytes())
    return out.getvalue()


@pytest.fixture(scope="module")
def sound():
    t = np.arange(16000 * 2) / 16000
    return FileInput("voice.wav", wav(0.3 * np.sin(2 * np.pi * 440 * t)), "audio/wav")


@pytest.fixture(scope="module")
def movie(tmp_path_factory):
    out = tmp_path_factory.mktemp("media") / "clip.mp4"
    subprocess.run(
        [
            imageio_ffmpeg.get_ffmpeg_exe(),
            "-hide_banner",
            "-nostdin",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=128x96:rate=12:duration=2",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:sample_rate=16000:duration=2",
            "-shortest",
            "-threads",
            "1",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            str(out),
        ],
        check=True,
    )
    return FileInput("clip.mp4", out.read_bytes(), "video/mp4")


def run(slug, files=(), **values):
    spec = TOOLS[slug]
    return spec.run(spec.inputs(values, files))


@pytest.fixture(scope="module")
def pictures():
    result = []
    for color in ("red", "blue"):
        buf = io.BytesIO()
        Image.new("RGB", (32, 24), color).save(buf, "PNG")
        result.append(FileInput(color + ".png", buf.getvalue(), "image/png"))
    return result


def samples(data):
    with wave.open(io.BytesIO(data)) as src:
        pcm = (
            np.frombuffer(src.readframes(src.getnframes()), dtype="<i2")
            .reshape((-1, src.getnchannels()))
            .astype(float)
            / 32768
        )
        return pcm, src.getframerate()


def test_every_media_tool_entry_point(movie, sound, pictures):
    catalog = TestClient(app).get("/api/catalog/tools").json()
    assert {row["id"] for row in catalog if row["group"] == "Media"} == set(TOOLS)
    assert len(TOOLS) == 40
    gif = run("gif-maker-media", pictures)
    with TestClient(app) as client:
        for slug, tool in TOOLS.items():
            if slug in CAPTURE:
                continue
            if slug == "gif-frames":
                inputs = [FileInput("movie.gif", gif.data, "image/gif")]
            elif slug == "gif-maker-media":
                inputs = pictures
            elif slug == "audio-joiner":
                inputs = [sound, sound]
            elif slug.startswith("video-") or slug in ("extract-audio", "mute-video"):
                inputs = [movie]
            elif slug.startswith("audio-") or slug in (
                "reverse-audio",
                "normalize-audio",
                "remove-silence",
                "stereo-to-mono",
            ):
                inputs = [sound]
            else:
                inputs = []
            values = (
                {"count": "3"}
                if slug == "video-thumbnails"
                else {"duration": "0.3", "bars": "1"}
                if not inputs
                else {}
            )
            response = client.post(
                "/api/catalog/" + slug,
                data={"values": json.dumps(values)},
                files=[("files", (f.name, f.content, f.media)) for f in inputs],
            )
            assert response.status_code == 200, (slug, response.text[:400])
            assert response.content


def test_sound_edits_change_samples_and_preserve_pitch_where_requested(sound):
    original, sr = samples(sound.content)
    cut, _ = samples(run("audio-trimmer", [sound], start="0.5", end="1.2").data)
    assert abs(len(cut) - round(0.7 * sr)) <= 4
    gain, _ = samples(run("audio-volume", [sound], gain="-6", fadein="0", fadeout="0").data)
    assert np.max(np.abs(gain)) / np.max(np.abs(original)) == pytest.approx(10 ** (-6 / 20), abs=0.002)
    normalized, _ = samples(run("normalize-audio", [sound], target="-3").data)
    assert np.max(np.abs(normalized)) == pytest.approx(10 ** (-3 / 20), abs=0.004)
    for slug, options, expected, duration in [
        ("audio-pitch", {"semitones": "12"}, 880, 2),
        ("audio-speed", {"factor": "2"}, 880, 1),
        ("audio-tempo", {"factor": "2"}, 440, 1),
    ]:
        pcm, rate = samples(run(slug, [sound], **options).data)
        segment = pcm[len(pcm) // 5 : len(pcm) * 4 // 5, 0]
        peak = np.argmax(np.abs(np.fft.rfft(segment * np.hanning(len(segment))))) * rate / len(segment)
        assert peak == pytest.approx(expected, abs=3), (slug, peak)
        assert len(pcm) / rate == pytest.approx(duration, abs=0.06)
    spec = run("audio-spectrogram", [sound])
    assert float(spec["text"].split(": ")[1].split()[0]) == pytest.approx(440, abs=4) and spec[
        "image"
    ].startswith("data:image/png")
    reversed_, _ = samples(run("reverse-audio", [sound]).data)
    np.testing.assert_allclose(reversed_[100:-100], original[::-1][100:-100], atol=0.0001)


def test_wave_joins_silence_and_channels(sound):
    left = np.linspace(-0.3, 0.3, 16000)
    right = np.zeros(16000)
    stereo = FileInput("stereo.wav", wav(np.stack([left, right], axis=1)))
    swapped, _ = samples(run("stereo-to-mono", [stereo], channels="Swap left and right").data)
    np.testing.assert_allclose(swapped[:, 0], right, atol=0.0001)
    np.testing.assert_allclose(swapped[:, 1], left, atol=0.0001)
    pcm, sr = samples(
        run("audio-joiner", [sound, sound], transition="Crossfade", seconds="0.4", rate="16000").data
    )
    assert len(pcm) / sr == pytest.approx(3.6, abs=0.02)
    quiet = np.zeros(6000)
    tone = 0.2 * np.sin(2 * np.pi * 440 * np.arange(6000) / 16000)
    clip = FileInput("pauses.wav", wav(np.concatenate([quiet, tone, quiet, tone, quiet])))
    trimmed, _ = samples(run("remove-silence", [clip], minimum="0.2", keep="0.02").data)
    assert 0.6 < len(trimmed) / 16000 < 1.2


def test_video_edits_dimensions_tracks_duration_and_images(movie, pictures):
    for slug, opts, size, duration, audio in [
        ("video-trim", {"start": ".5", "end": "1.2"}, (128, 96), 0.7, True),
        ("video-crop", {"ratio": "Square (1:1)"}, (96, 96), 2, True),
        ("video-compress", {"side": "64", "bitrate": "96"}, (64, 48), 2, True),
        ("video-resize", {"width": "80", "height": "40", "fit": "Stretch"}, (80, 40), 2, True),
        ("video-rotate", {"turn": "Clockwise 90°"}, (96, 128), 2, True),
        ("mute-video", {}, (128, 96), 2, False),
        ("video-speed", {"factor": "2"}, (128, 96), 1, True),
        ("video-converter", {"format": "WebM"}, (128, 96), 2, True),
    ]:
        output = run(slug, [movie], **opts)
        with Job([FileInput(output.name, output.data)]) as j:
            info = j.probe()
            assert (info.width, info.height) == size and bool(info.audio) == audio
            assert info.duration == pytest.approx(duration, abs=0.19), (slug, info.duration)
    result = run("video-frames", [movie], mode="Timestamps", times="0, 1")
    with zipfile.ZipFile(io.BytesIO(result.data)) as archive:
        assert len(archive.namelist()) == 2
        image = Image.open(io.BytesIO(archive.read(archive.namelist()[0])))
        assert image.size == (128, 96)
    animation = run("gif-maker-media", pictures, delay="220")
    frames = run("gif-frames", [FileInput("frames.gif", animation.data)])
    with zipfile.ZipFile(io.BytesIO(frames.data)) as archive:
        timing = json.loads(archive.read("timing.json"))
        assert [f["duration_ms"] for f in timing["frames"]] == [220, 220]
        assert Image.open(io.BytesIO(archive.read("frame-0002.png"))).getpixel((10, 10))[:3] == (0, 0, 255)
    with pytest.raises(ValueError):
        run("video-frames", [movie], times="12")


def test_synthesis_timing_and_dtmf():
    data, rate = samples(run("dtmf-generator", keys="5", tone="200").data)
    mags = np.abs(np.fft.rfft(data[:, 0] * np.hanning(len(data))))
    peaks = [
        np.argmax(mags[int(a * len(data) / rate) : int(b * len(data) / rate)]) * rate / len(data) + a
        for a, b in [(600, 1000), (1100, 1600)]
    ]
    assert peaks == pytest.approx([770, 1336], abs=6)
    data, rate = samples(run("metronome", bpm="120", bars="2", beats="4").data)
    assert len(data) == rate * 4
    binaural, _ = samples(run("binaural-beats", frequency="220", difference="8", duration="1").data)
    assert [np.argmax(np.abs(np.fft.rfft(binaural[:, i]))) for i in (0, 1)] == [220, 228]
