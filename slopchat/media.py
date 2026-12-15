"""ffmpeg/ffprobe helpers. Everything is cached on disk so reruns are free."""
from __future__ import annotations

import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image


def probe(video: Path) -> dict:
    out = subprocess.run(["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams",
                          str(video)], capture_output=True, text=True, check=True).stdout
    d = json.loads(out)
    v = next(s for s in d["streams"] if s["codec_type"] == "video")
    num, den = (v.get("avg_frame_rate") or v.get("r_frame_rate") or "30/1").split("/")
    w, h = int(v["width"]), int(v["height"])
    # phones store portrait video as landscape + a rotation flag; ffmpeg auto-rotates when decoding
    rot = next((sd.get("rotation") for sd in v.get("side_data_list", []) if "rotation" in sd),
               v.get("tags", {}).get("rotate", 0))
    if abs(int(float(rot or 0))) % 180 == 90:
        w, h = h, w
    dur = d["format"].get("duration") or v.get("duration")
    if not dur:
        raise ValueError(f"cannot read the duration of {video}")
    return {
        "duration": float(dur),
        "width": w,
        "height": h,
        "fps": float(num) / float(den or 1) if float(num) else 30.0,
        "has_audio": any(s["codec_type"] == "audio" for s in d["streams"]),
    }


def grab_frame(video: Path, t: float, out: Path, width: int) -> Path:
    if not out.exists():
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{t:.3f}", "-i", str(video), "-frames:v", "1",
                        "-vf", f"scale={width}:-2", "-q:v", "5", str(out)], check=True)
    return out


def grab_frames(video: Path, times: list[float], out_dir: Path, width: int, workers: int = 8) -> list[Path]:
    """Keyframe-seek per timestamp, in parallel: far cheaper than decoding the whole video."""
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = [out_dir / f"{t:09.2f}.jpg" for t in times]
    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(lambda tp: grab_frame(video, tp[0], tp[1], width), zip(times, paths)))
    return paths


def signature(path: Path) -> list[int]:
    """32x18 grayscale fingerprint for spotting frames where nothing changed."""
    with Image.open(path) as im:
        return list(im.convert("L").resize((32, 18), Image.BILINEAR).tobytes())


def diff(a: list[int], b: list[int]) -> float:
    return sum(abs(x - y) for x, y in zip(a, b)) / (255 * len(a))


def audio_levels(path: Path, step: float = 0.5, demuxer: str | None = None, rate: int = 16000,
                 timeout: float = 900) -> list[float]:
    """Loudness (dBFS, RMS) of each `step`-second window of the first audio stream, mixed to mono at `rate`.

    One ffmpeg decode piped as PCM, then a C-speed sum of squares per window (math.sumprod): ~0.1 s per 5 minutes
    of audio, no numpy. `demuxer` forces ffmpeg's input format (the server passes it for uploaded files, so a file
    can't pick its own demuxer); only local files are readable. Returns [] when there is no decodable audio.
    """
    import array
    import math
    import threading

    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-protocol_whitelist", "file"]
    if demuxer:
        cmd += ["-f", demuxer]
    cmd += ["-i", f"file:{Path(path).resolve()}", "-map", "0:a:0", "-vn", "-ac", "1", "-ar", str(rate),
            "-f", "s16le", "pipe:1"]
    n = max(1, int(round(step * rate)))
    floor = -96.0
    full = 32768.0 ** 2
    out: list[float] = []
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    except OSError:
        return []
    watchdog = threading.Timer(timeout, proc.kill)  # a wedged decode must never hang the analysis
    watchdog.start()
    try:
        while True:
            chunk = proc.stdout.read(n * 2)
            if len(chunk) < 2 or (len(chunk) < n // 2 and out):  # drop a tiny tail window (<25% of a step)
                break
            a = array.array("h")
            a.frombytes(chunk[: len(chunk) // 2 * 2])
            ms = math.sumprod(a, a) / len(a)
            out.append(round(max(floor, 10 * math.log10(ms / full)) if ms > 0 else floor, 1))
    finally:
        watchdog.cancel()
        proc.stdout.close()
        proc.wait()
    return out


def extract_audio(video: Path, out: Path, start: float = 0, dur: float | None = None) -> Path:
    if not out.exists():
        cmd = ["ffmpeg", "-v", "error", "-y", "-ss", f"{start:.3f}"]
        if dur:
            cmd += ["-t", f"{dur:.3f}"]
        cmd += ["-i", str(video), "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k", str(out)]
        subprocess.run(cmd, check=True)
    return out
