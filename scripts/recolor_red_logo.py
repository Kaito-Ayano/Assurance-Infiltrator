#!/usr/bin/env python3
"""Recolour the Assurance Infiltrator chip-board logo from legacy cyan/blue to the
'Red Research' palette (#C44822, #C18590, #CC8600, #EA8B8F, #FFA600). Local asset
maintenance only; shape/transparency remain untouched."""
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parents[1]
SHOTS = WORKSPACE / "06_截图与录像"
TARGETS = [
    ROOT / "overview" / "assets" / "logo.png",
    SHOTS / "logo_v2_chip-board_1024.png",
    SHOTS / "logo_v2_chip-board_compact_512.png",
    SHOTS / "logo_v2_chip-board_wordmark_1600x900.png",
]
# Fire/red-research ramp: deep wine -> crimson -> vermilion -> rose -> amber -> cream.
STOPS = np.array([0.0, 0.16, 0.38, 0.58, 0.78, 0.92, 1.0])
COLORS = np.array([
    [11, 3, 3],      # deep wine black
    [42, 12, 8],     # wine
    [120, 32, 18],   # dark crimson
    [196, 72, 34],   # vermilion
    [234, 139, 143], # rose light
    [255, 166, 0],   # amber
    [255, 241, 234], # warm cream
], dtype=np.float64)


def recolour(img: Image.Image) -> Image.Image:
    rgba = np.asarray(img.convert("RGBA"), dtype=np.float64)
    rgb = rgba[..., :3] / 255.0
    alpha = rgba[..., 3:4]
    # perceptual luminance
    lum = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]
    # Saturation carries the neon identity: saturated pixels take the fire ramp;
    # neutral pixels become warm cream / wine-tinted paper instead of cold grey.
    mx = rgb.max(axis=2)
    mn = rgb.min(axis=2)
    sat = np.where(mx > 1e-5, (mx - mn) / np.maximum(mx, 1e-5), 0.0)
    # lift saturation boost so dim neon traces still read as red
    l = np.clip(lum ** 0.92, 0.0, 1.0)
    l = np.clip(l + sat * 0.10, 0.0, 1.0)
    out = np.stack([np.interp(l, STOPS, COLORS[:, c]) for c in range(3)], axis=-1)
    # Neutral bright UI text: cream rather than grey. Neutral mid-tones: warm brown.
    neutral = sat < 0.16
    warm_gray = np.stack([
        np.interp(l, [0.0, 0.35, 0.7, 1.0], [14, 90, 196, 255]),
        np.interp(l, [0.0, 0.35, 0.7, 1.0], [6, 42, 120, 241]),
        np.interp(l, [0.0, 0.35, 0.7, 1.0], [5, 30, 86, 234]),
    ], axis=-1)
    out = np.where(neutral[..., None], warm_gray, out)
    res = np.concatenate([np.clip(out, 0, 255), alpha], axis=-1).astype(np.uint8)
    return Image.fromarray(res, "RGBA")


def main() -> None:
    for path in TARGETS:
        if not path.exists():
            print("missing", path)
            continue
        img = Image.open(path)
        out = recolour(img)
        out.save(path)
        print("recoloured", path.name, img.size)


if __name__ == "__main__":
    main()