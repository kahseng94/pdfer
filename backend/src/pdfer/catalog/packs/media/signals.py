"""Generate downloadable PCM signals with sample-accurate timing."""

import io
import math
import wave

import numpy as np

from pdfer.developer.model import Download, Tool, choice, field_spec as field

RATE = 44100
LENGTH = field("duration", "Duration (seconds)", "number", 3)
LEVEL = field("level", "Peak level (%)", "number", 25)


def envelope(n, fade=0.008):
    ramp = min(n // 2, round(RATE * fade))
    values = np.ones(n, dtype=np.float32)
    if ramp:
        start = np.linspace(0, 1, ramp, dtype=np.float32)
        values[:ramp] = start
        values[-ramp:] = start[::-1]
    return values


def wav(signal, level, label):
    if signal.ndim == 1:
        signal = signal[:, None]
    pcm = np.rint(np.clip(signal * level, -1, 1) * 32767).astype("<i2")
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(signal.shape[1])
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm.tobytes())
    return Download(label + ".wav", out.getvalue(), "audio/wav")


def blep(phase, step):
    correction = np.zeros_like(phase)
    left = phase < step
    right = phase > 1 - step
    x = phase[left] / step
    correction[left] = 2 * x - x * x - 1
    x = (phase[right] - 1) / step
    correction[right] = x * x + 2 * x + 1
    return correction


def synth(v, kind):
    level = v.number("level", 0.1, 100) / 100
    if kind == "metronome":
        bpm = v.number("bpm", 30, 260)
        beats = v.number("beats", 1, 16, integer=True)
        bars = v.number("bars", 1, 64, integer=True)
        duration = bars * beats * 60 / bpm
        if duration > 180:
            raise ValueError("Choose bars and tempo totaling at most three minutes.")
        data = np.zeros(round(RATE * duration), dtype=np.float32)
        for beat in range(beats * bars):
            start = round(beat * 60 / bpm * RATE)
            n = min(round(0.055 * RATE), len(data) - start)
            t = np.arange(n) / RATE
            accented = beat % beats == 0 and v.text("accent") == "Accent first beat"
            data[start : start + n] = (
                np.sin(2 * np.pi * (1800 if accented else 1050) * t) * np.exp(-t * 65) * envelope(n, 0.002)
            )
        return wav(data, level, kind)
    if kind == "dtmf":
        keys = "123A456B789C*0#D"
        low = (697, 770, 852, 941)
        high = (1209, 1336, 1477, 1633)
        digits = "".join(c for c in v.text("keys").upper() if c not in " -()\t\n")
        if not digits or any(c not in keys for c in digits) or len(digits) > 240:
            raise ValueError("Enter 1–240 keypad characters (0–9, *, #, A–D).")
        n = round(v.number("tone", 40, 2000) * RATE / 1000)
        gap = round(v.number("gap", 0, 2000) * RATE / 1000)
        total = len(digits) * n + (len(digits) - 1) * gap
        if total > RATE * 180:
            raise ValueError("Use a sequence shorter than three minutes.")
        t = np.arange(n) / RATE
        data = np.zeros(total, dtype=np.float32)
        for i, key in enumerate(digits):
            row, col = divmod(keys.index(key), 4)
            start = i * (n + gap)
            data[start : start + n] = (
                0.5
                * (np.sin(2 * np.pi * low[row] * t) + np.sin(2 * np.pi * high[col] * t))
                * envelope(n, 0.004)
            )
        return wav(data, level, kind)
    duration = v.number("duration", 0.05, 120)
    n = round(duration * RATE)
    t = np.arange(n, dtype=np.float64) / RATE
    if kind == "tone":
        f = v.number("frequency", 1, 20000)
        phase = np.mod(t * f, 1)
        shape = v.text("wave")
        if shape == "Sine":
            data = np.sin(2 * np.pi * phase)
        elif shape == "Triangle":
            data = 4 * np.abs(phase - 0.5) - 1
        elif shape == "Sawtooth":
            data = 2 * phase - 1 - blep(phase, f / RATE)
        else:
            data = (
                np.where(phase < 0.5, 1.0, -1.0)
                + blep(phase, f / RATE)
                - blep(np.mod(phase + 0.5, 1), f / RATE)
            )
    elif kind == "noise":
        noise = np.random.default_rng().standard_normal(n, dtype=np.float32)
        color = v.text("color")
        if color == "White":
            data = noise
        else:
            spectrum = np.fft.rfft(noise)
            frequency = np.fft.rfftfreq(n, 1 / RATE)
            spectrum[0] = 0
            spectrum[1:] /= np.maximum(20, frequency[1:]) ** (0.5 if color == "Pink" else 1)
            data = np.fft.irfft(spectrum, n)
        data /= max(float(np.max(np.abs(data))), 1e-9)
    elif kind == "sweep":
        start, end = (v.number(k, 1, 20000) for k in ("from", "to"))
        if start == end:
            cycles = start * t
        elif v.text("curve") == "Linear":
            cycles = start * t + (end - start) * t * t / (2 * duration)
        else:
            k = math.log(end / start) / duration
            cycles = start * np.expm1(k * t) / k
        data = np.sin(2 * np.pi * cycles)
    else:
        base = v.number("frequency", 20, 18000)
        difference = v.number("difference", 0.1, 100)
        data = np.column_stack([np.sin(2 * np.pi * base * t), np.sin(2 * np.pi * (base + difference) * t)])
    fade = envelope(n)
    data *= fade if data.ndim == 1 else fade[:, None]
    return wav(data, level, kind)


TOOLS = [
    Tool(
        "tone-generator",
        "Tone Generator",
        lambda v: synth(v, "tone"),
        [
            choice("wave", "Waveform", ["Sine", "Square", "Sawtooth", "Triangle"]),
            field("frequency", "Frequency (Hz)", "number", 440),
            LENGTH,
            LEVEL,
        ],
        "Generate tone",
    ),
    Tool(
        "noise-generator",
        "White / Pink / Brown Noise",
        lambda v: synth(v, "noise"),
        [choice("color", "Noise color", ["White", "Pink", "Brown"]), LENGTH, LEVEL],
        "Generate noise",
    ),
    Tool(
        "metronome",
        "Metronome",
        lambda v: synth(v, "metronome"),
        [
            field("bpm", "Beats per minute", "number", 100),
            field("beats", "Beats per bar", "number", 4),
            field("bars", "Bars", "number", 4),
            choice("accent", "Accent", ["Accent first beat", "Even clicks"]),
            LEVEL,
        ],
        "Generate click track",
    ),
    Tool(
        "frequency-sweep",
        "Frequency Sweep",
        lambda v: synth(v, "sweep"),
        [
            field("from", "Starting frequency (Hz)", "number", 100),
            field("to", "Ending frequency (Hz)", "number", 4000),
            choice("curve", "Sweep", ["Logarithmic", "Linear"]),
            LENGTH,
            LEVEL,
        ],
        "Generate sweep",
    ),
    Tool(
        "binaural-beats",
        "Binaural Beats",
        lambda v: synth(v, "binaural"),
        [
            field("frequency", "Left ear (Hz)", "number", 220),
            field("difference", "Difference between ears (Hz)", "number", 8),
            LENGTH,
            LEVEL,
        ],
        "Generate stereo audio",
    ),
    Tool(
        "dtmf-generator",
        "DTMF Tone Generator",
        lambda v: synth(v, "dtmf"),
        [
            field("keys", "Keypad sequence", default="123#"),
            field("tone", "Tone length (ms)", "number", 150),
            field("gap", "Gap (ms)", "number", 70),
            LEVEL,
        ],
        "Generate keypad tones",
    ),
]
