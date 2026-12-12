"""Estimate the centered native view from paired +Y translations on level ground.

Run with Python, Pillow and numpy. Each input is a trusted local project.test
report with alternating camera pairs. Files and captures stay on this machine.
The result describes one projection at the tested pitch, distance and aspect.
"""
from pathlib import Path
import hashlib
import json
import math
import sys

import numpy as np
from PIL import Image


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def field(evidence):
    path = Path(evidence["file"])
    require(hashlib.sha256(path.read_bytes()).hexdigest() == evidence["sha256"], "frame digest")
    require(evidence["includeUI"] is False, "UI overlay")
    with Image.open(path) as image:
        pixels = np.asarray(image.convert("L"), dtype=float)
    require(abs(pixels.shape[1] / pixels.shape[0] - 16 / 9) < .01, "aspect ratio")
    return pixels[:, 3:] - pixels[:, :-3]


def measure(a, b):
    x, y = field(a), field(b)
    height, width = x.shape
    require(y.shape == x.shape, "frame dimensions")
    first, last = a["observed"], b["observed"]
    dy = last["target"]["y"] - first["target"]["y"]
    require(abs(dy - 2) < .01 and first["target"]["x"] == last["target"]["x"], "camera shift")
    for camera in (first, last):
        require(abs(camera["pitch"] - 54.8438) < .01 and
                camera["yaw"] == 0 and camera["distance"] == 28, "camera settings")

    # Zero padding prevents wrapped image content from creating false matches.
    n = 2 * width
    cross = np.conjugate(np.fft.rfft(x, n=n)) * np.fft.rfft(y, n=n)
    scores = np.fft.irfft(cross, n=n)[:, :height // 3]
    scores /= np.sqrt((x * x).sum(axis=1) * (y * y).sum(axis=1))[:, None] + 1.e-6
    samples = []
    for j in range(height // 4, 3 * height // 4, 8):
        row = scores[j:j + 8].mean(axis=0)
        k = np.argmax(row)
        if k < 10 or k >= len(row) - 1 or row[k] < .23:
            continue
        curvature = row[k - 1] - 2 * row[k] + row[k + 1]
        if curvature >= -1.e-9:
            continue
        shift = k + .5 * (row[k - 1] - row[k + 1]) / curvature
        # Ground plane perspective changes the scale with image row.
        v = j + 4 - height * .5
        scale = shift / dy - v / 28 / math.tan(math.radians(first["pitch"]))
        if scale > 0:
            samples.append(height * .5 / scale)
    require(len(samples) > 10, "insufficient correlated strips")
    return dict(target=first["target"], dy=dy, height=height, strips=len(samples),
                quantiles=np.quantile(samples, [.1, .5, .9]).tolist(),
                hashes=[a["sha256"], b["sha256"]])


def calibrate(path):
    report = json.loads(path.read_text(encoding="utf-8-sig"))
    require(report["outcome"] == "passed" and report["state"] == "completed", "incomplete job")
    frames = [c["evidence"] for c in report["checks"]
              if c["id"].startswith("view:") and c["status"] == "passed"]
    require(len(frames) >= 2 and len(frames) % 2 == 0, "missing camera pair")
    pairs = [measure(frames[i], frames[i + 1]) for i in range(0, len(frames), 2)]
    return dict(source=report["sourceSha256"], pairs=pairs,
                halfHeight=float(np.median([p["quantiles"][1] for p in pairs])))


if __name__ == "__main__":
    if len(sys.argv) < 2:
        raise SystemExit("world-camera-calibration.py RESULT.json [RESULT.json ...]")
    print(json.dumps([calibrate(Path(f)) for f in sys.argv[1:]], indent=2))
