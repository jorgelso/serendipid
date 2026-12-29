"""
The "measure" step of the Creativity section: what code can tell about a post
without a model. Cuts, colours, brightness and camera movement, plus the
contact sheets the look step (look.py) shows to the model.

    python -m core.creative.measure SHORTCODE OUT_DIR

writes OUT_DIR/measured.json and the sheets as jpegs. It runs as its own
process (measure_post()), like main.py, so that a broken video file can hang
or crash this step without touching the server.
"""

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Dict, List, Tuple

# Raise when a change makes old and new measurements differ.
EXTRACTOR_VERSION = 8

MAX_FRAMES, MAX_FRAMES_FAST = 24, 40  # the larger number is for edits with more than 24 shots
# Longer clips are read at a lower frame rate, so decoded frames stay below about 700 MB.
MAX_DECODED = 7200
TIMEOUT_S = 300
VIDEO_TYPES, IMAGE_TYPES = (".mp4", ".mov", ".webm"), (".jpg", ".jpeg", ".png", ".webp")


class MeasureError(Exception):
    """The stored media could not be measured."""


def measure_post(shortcode: str) -> Tuple[Dict, List[Tuple[str, bytes]]]:
    """(measurements, [(sheet label, jpeg bytes)]) for one stored post, from a process of its own."""
    with tempfile.TemporaryDirectory(prefix="serendipid-measure-") as out:
        try:
            done = subprocess.run([sys.executable, "-m", "core.creative.measure", shortcode, out],
                                  cwd=Path(__file__).resolve().parents[2], capture_output=True, text=True,
                                  timeout=TIMEOUT_S)
        except subprocess.TimeoutExpired:
            raise MeasureError(f"measuring took longer than {TIMEOUT_S} seconds")
        if done.returncode:
            raise MeasureError((done.stderr.strip().splitlines() or ["measuring crashed"])[-1][:300])
        files = sorted(Path(out).glob("frames_*.jpg"), key=lambda p: int(p.stem[7:]))
        sheets = [(f"Sheet {i + 1}", p.read_bytes()) for i, p in enumerate(files)]
        strip = Path(out) / "strip.jpg"
        if strip.exists():
            sheets.append(("Detail strip", strip.read_bytes()))
        return json.loads((Path(out) / "measured.json").read_text()), sheets


def media_files(folder: Path) -> Tuple[List[Path], List[Path]]:
    """(videos, images) in slide order. Thumbnails count as images only when there is nothing else."""
    if not folder.is_dir():
        return [], []
    names = sorted(folder.iterdir(), key=lambda p: [int(x) if x.isdigit() else x for x in re.split(r"(\d+)", p.name)])
    videos = [p for p in names if p.suffix.lower() in VIDEO_TYPES]
    images = [p for p in names if p.suffix.lower() in IMAGE_TYPES]
    slides = [p for p in images if "thumb" not in p.name.lower()]
    return videos, slides or ([] if videos else images)


# Everything below runs in the separate process only, so the server never loads OpenCV for it.

def _palette(pixels, k=6):
    import cv2
    import numpy as np

    lab = cv2.cvtColor(pixels.reshape(-1, 1, 3).astype(np.uint8), cv2.COLOR_RGB2LAB).reshape(-1, 3).astype(np.float32)
    if len(lab) > 20000:
        lab = lab[np.random.default_rng(0).choice(len(lab), 20000, replace=False)]
    cv2.setRNGSeed(0)
    _, labels, centres = cv2.kmeans(lab, k, None, (3, 30, .5), 3, cv2.KMEANS_PP_CENTERS)
    share = np.bincount(labels.ravel(), minlength=k) / len(lab)
    rgb = cv2.cvtColor(centres.reshape(-1, 1, 3).clip(0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB).reshape(-1, 3)
    return [{"hex": "#%02x%02x%02x" % tuple(int(x) for x in rgb[i]), "share": round(float(share[i]), 3)}
            for i in np.argsort(-share)]


def _colour_and_light(frames):
    import cv2
    import numpy as np

    small = np.stack([cv2.resize(f, (72, 128)) for f in frames])
    lab = np.stack([cv2.cvtColor(f, cv2.COLOR_RGB2LAB) for f in small]).astype(float)
    hsv = np.stack([cv2.cvtColor(f, cv2.COLOR_RGB2HSV) for f in small])
    light, a, b = lab[..., 0] / 2.55, lab[..., 1] - 128, lab[..., 2] - 128
    r, g, blue = (small[..., i].astype(float) for i in range(3))
    rg, yb = r - g, (r + g) / 2 - blue
    return {
        "palette": _palette(small.reshape(-1, 3)),
        "lightness_mean": round(float(light.mean()), 1),
        "lightness_p5_p95": [round(float(x), 1) for x in np.percentile(light, [5, 95])],
        "dark_share_L_below_15": round(float((light < 15).mean()), 3),
        "saturation_mean": round(float(hsv[..., 1].mean() / 2.55), 1),
        "colorfulness": round(float(np.hypot(rg.std(), yb.std()) + .3 * np.hypot(rg.mean(), yb.mean())), 1),
        "warm_cool_b": round(float(b.mean()), 1),
        "near_monochrome": bool(np.hypot(a, b).mean() < 5),
    }


def _font():
    from PIL import ImageFont

    for path in ("/System/Library/Fonts/Helvetica.ttc", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        if Path(path).exists():
            return ImageFont.truetype(path, 19)
    return ImageFont.load_default(19)


def _save_sheet(items, path, cell, cols, quality):
    """items: [(RGB array, label)], pasted into a grid of `cell` = (width, height) with the label above each."""
    from PIL import Image, ImageDraw

    width, height = cell
    sheet = Image.new("RGB", (cols * (width + 6), -(-len(items) // cols) * (height + 30)), "white")
    draw, font = ImageDraw.Draw(sheet), _font()
    for i, (pixels, label) in enumerate(items):
        image = Image.fromarray(pixels)
        image.thumbnail(cell)
        x, y = (i % cols) * (width + 6), (i // cols) * (height + 30)
        sheet.paste(image, (x + (width - image.width) // 2, y + 26))
        draw.text((x + 4, y + 2), label, fill="black", font=font)
    sheet.save(path, quality=quality)


def _save_frames(items, path, aspect):
    cols, width, height = (4, 360, 640) if aspect < .8 else (3, 480, 600) if aspect < 1.2 else (2, 720, 405)
    _save_sheet(items, path, (width, min(height, int(width / aspect))), cols, 86)


def _decode_small(path, width=128):
    """(frames, frames per second, (width, height)) with every frame scaled down."""
    import cv2

    clip = cv2.VideoCapture(str(path))
    fps = clip.get(cv2.CAP_PROP_FPS) or 30
    step = max(1, -(-int(clip.get(cv2.CAP_PROP_FRAME_COUNT)) // MAX_DECODED))
    frames, i = [], 0
    while clip.grab():
        if i % step == 0:
            ok, frame = clip.retrieve()
            if not ok:
                break
            height = max(2, round(frame.shape[0] * width / frame.shape[1]))
            frames.append(cv2.cvtColor(cv2.resize(frame, (width, height), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2RGB))
        i += 1
    size = (int(clip.get(cv2.CAP_PROP_FRAME_WIDTH)), int(clip.get(cv2.CAP_PROP_FRAME_HEIGHT)))
    clip.release()
    return frames, fps / step, size


def _grab(path, times):
    """Full-size frames (640 px high, or 720 px wide for landscape) at the given seconds."""
    import cv2

    clip = cv2.VideoCapture(str(path))
    fps, count = clip.get(cv2.CAP_PROP_FPS) or 30, int(clip.get(cv2.CAP_PROP_FRAME_COUNT))
    wanted = {min(max(round(t * fps), 0), max(count - 1, 0)) for t in times}
    found, i = {}, 0
    while i <= max(wanted, default=-1) and clip.grab():
        if i in wanted:
            ok, frame = clip.retrieve()
            if ok:
                scale = 640 / frame.shape[0] if frame.shape[0] >= frame.shape[1] else 720 / frame.shape[1]
                small = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
                found[i] = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)
        i += 1
    clip.release()
    if not found:
        raise MeasureError("no frames could be read")
    return [found[min(found, key=lambda k: abs(k - t * fps))] for t in times]


def _gradual_changes(frames, cuts):
    """Middle of slow transitions: a large difference over 12 frames without a single jump, away from the cuts."""
    import functools

    import cv2
    import numpy as np

    @functools.lru_cache(maxsize=40)
    def hsv(i):
        h = cv2.cvtColor(frames[i], cv2.COLOR_RGB2HSV).astype(np.float32)
        h[..., 1] *= np.minimum(1, h[..., 2] / 64)
        return h

    def difference(i, j):
        d = np.abs(hsv(i) - hsv(j))
        return float((d[..., 1].mean() + d[..., 2].mean()) / 2)

    found, gap = [], 12
    i = gap
    while i < len(frames):
        if (difference(i - gap, i) >= 34 and not any(i - gap - 3 <= c <= i + 3 for c in cuts)
                and max(difference(j - 1, j) for j in range(i - gap + 1, i + 1)) < 18):
            found.append(i - gap // 2)
            i += 2 * gap
        else:
            i += 3
    return found


def _camera_move(frames, fps, start, end):
    """What the camera does between two frames, from tracked points, or None. `weight` is how much it moves."""
    import cv2
    import numpy as np

    step, rows = max(1, round(fps / 8)), []
    numbers = list(range(start, end, step))
    for i, j in zip(numbers, numbers[1:]):
        a, b = (cv2.cvtColor(frames[k], cv2.COLOR_RGB2GRAY) for k in (i, j))
        p = cv2.goodFeaturesToTrack(a, 200, .01, 5)
        if p is None or len(p) < 12:
            continue
        q, status, _ = cv2.calcOpticalFlowPyrLK(a, b, p, None, winSize=(15, 15), maxLevel=3)
        p, q = p[status.ravel() == 1], q[status.ravel() == 1]
        if len(p) < 12:
            continue
        matrix, inliers = cv2.estimateAffinePartial2D(p, q, ransacReprojThreshold=1.0)
        if matrix is None:
            continue
        height, width = a.shape
        centre, seconds = matrix @ np.array([width / 2, height / 2, 1]), (j - i) / fps
        scale = np.hypot(matrix[0, 0], matrix[1, 0])
        still = float((np.linalg.norm((q - p).reshape(-1, 2), axis=1) < .15).mean())
        rows.append([(centre[0] - width / 2) / width * 100 / seconds, (centre[1] - height / 2) / width * 100 / seconds,
                     (scale - 1) * 100 / seconds, np.degrees(np.arctan2(matrix[1, 0], matrix[0, 0])) / seconds,
                     float(inliers.mean()), still])
    if len(rows) < 2:
        return None
    rows = np.array(rows)
    x, y, zoom, roll, agreement, still = np.median(rows, 0)
    shake = float(np.median(np.abs(np.diff(rows[:, :2], axis=0)).sum(1)))
    labels = []  # the picture moves right when the camera pans left
    if abs(x) > 6:
        labels.append("pan left" if x > 0 else "pan right")
    if abs(y) > 6:
        labels.append("tilt up" if y > 0 else "tilt down")
    if abs(zoom) > 5:
        labels.append("push in or zoom in" if zoom > 0 else "pull back or zoom out")
    if abs(roll) > 6:
        labels.append("roll")
    weak = bool(agreement < .5 or still > .4)
    return {"labels": labels or ["unsteady" if shake > 6 else "steady"], "weak": weak,
            "weight": 0 if weak else abs(x) + abs(y) + abs(zoom)}


def _sound(path):
    import numpy as np

    try:
        done = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-map", "0:a:0", "-ac", "1", "-ar", "22050",
                               "-f", "s16le", "-"], capture_output=True)
    except FileNotFoundError:
        return {}
    samples = np.frombuffer(done.stdout[:len(done.stdout) // 2 * 2], np.int16).astype(np.float32) / 32768
    quarter = 22050 // 4
    if len(samples) < 2 * quarter:
        return {"has_audio": False}
    blocks = samples[:len(samples) // quarter * quarter].reshape(-1, quarter)
    level = 20 * np.log10(np.sqrt((blocks ** 2).mean(1)) + 1e-5)
    return {"has_audio": True, "quiet_share_below_-45db": round(float((level < -45).mean()), 2)}


def _frame_choice(shots, parts, n, fps):
    """([(frame number, shot index)], how many would be ideal): one per shot, more for long shots."""
    import numpy as np

    top = MAX_FRAMES_FAST if len(shots) + len(parts) > MAX_FRAMES else MAX_FRAMES
    long_shot = max(2.5, n / fps / top)

    def shot_at(frame):
        return max(k for k, (start, _) in enumerate(shots) if start <= frame)

    chosen = []
    for k, (start, end) in enumerate(shots):
        count = max(1, int((end - start) / fps // long_shot))
        chosen += [(start + (end - start) * (i + .5) / count, k) for i in range(count)]
    wanted = len(chosen)
    if len(chosen) > top:
        chosen = [chosen[int(i)] for i in np.linspace(0, len(chosen) - 1, top).round()]
    # Then pictures just after changes in part of the frame.
    extra = [p + 3 for p in parts if min(abs(p + 3 - t) for t, _ in chosen) > .4 * fps]
    room = min(len(extra), top - len(chosen))
    if room > 0:
        picks = [extra[int(i)] for i in np.linspace(0, len(extra) - 1, room).round()]
        chosen = sorted(chosen + [(p, shot_at(p)) for p in picks])
    if len(chosen) < 8 and n > 16:  # very short or single-shot clips still get 8
        chosen = [(n * (i + .5) / 8, shot_at(n * (i + .5) / 8)) for i in range(8)]
    return chosen, wanted


def _measure_video(path, out):
    import numpy as np

    from core.creative.cuts import find_cuts

    frames, fps, size = _decode_small(path)
    n = len(frames)
    if n < 3:
        raise MeasureError("no frames could be read")
    cuts, parts, jumps = find_cuts(frames)
    soft = _gradual_changes(frames, cuts + parts)
    edges = [0, *cuts, n]
    shots = list(zip(edges, edges[1:]))
    lengths = np.array([(end - start) / fps for start, end in shots])
    aspect = size[0] / size[1]

    chosen, wanted = _frame_choice(shots, parts, n, fps)
    items = [(image, f"{t / fps:.1f}s  shot {k + 1}/{len(shots)}")
             for image, (t, k) in zip(_grab(path, [t / fps for t, _ in chosen]), chosen)]
    for i in range(0, len(items), 8):
        _save_frames(items[i:i + 8], out / f"frames_{i // 8 + 1}.jpg", aspect)

    moves = [(k, _camera_move(frames, fps, start + 1, end - 1)) for k, (start, end) in enumerate(shots) if lengths[k] >= .6]
    moves = [(k, move) for k, move in moves if move]

    # Four close frames of the shot that moves most, then four across a cut.
    strip = []
    if moves:
        k = max(moves, key=lambda m: m[1]["weight"])[0]
        span, middle = min(1.2, lengths[k] * .8), sum(shots[k]) / 2 / fps
        strip += [(middle - span / 2 + span * i / 3, f"moving, shot {k + 1}") for i in range(4)]
    if cuts:
        strip += [(max(0, cuts[len(cuts) // 2] / fps + o), "across a cut") for o in (-.12, -.04, .04, .12)]
    elif soft:
        strip += [(max(0, soft[len(soft) // 2] / fps + o), "gradual change") for o in (-.4, -.13, .13, .4)]
    if strip:
        images = _grab(path, [t for t, _ in strip])
        _save_frames([(im, f"{t:.2f}s  {label}") for im, (t, label) in zip(images, strip)], out / "strip.jpg", aspect)

    seconds = {}
    for k, move in moves:
        for label in move["labels"]:
            seconds[label] = seconds.get(label, 0) + float(lengths[k])
    return {
        "kind": "video", "duration_s": round(n / fps, 1), "size": list(size),
        "shots": {
            "count": len(shots), "median_s": round(float(np.median(lengths)), 2),
            "shortest_s": round(float(lengths.min()), 2), "longest_s": round(float(lengths.max()), 2),
            "per_minute": round(len(cuts) / (n / fps) * 60, 1),
            "starts_s": [round(start / fps, 2) for start, _ in shots][:200],
            "possible_gradual_changes_s": [round(i / fps, 1) for i in soft][:40],
            "part_of_frame_changes_s": [round(i / fps, 2) for i in parts][:200],
            "other_jumps_ignored": jumps,
        },
        "look": _colour_and_light([frames[int(i)] for i in np.linspace(0, n - 1, min(48, n))]),
        "camera": {
            "seconds_by_label": {k: round(v, 1) for k, v in sorted(seconds.items(), key=lambda x: -x[1])},
            "shots_measured": len(moves), "shots_weak": sum(move["weak"] for _, move in moves),
        },
        "first_last_frame_difference": round(float(np.abs(frames[0].astype(int) - frames[-1].astype(int)).mean()), 1),
        "frames_shown": len(items), "frames_wanted": wanted, "sound": _sound(path),
    }


def _measure_images(paths, out):
    import numpy as np
    from PIL import Image

    pictures = [Image.open(p).convert("RGB") for p in paths]
    items = []
    for i, picture in enumerate(pictures):
        small = picture.copy()
        small.thumbnail((720, 900))
        items.append((np.array(small), f"image {i + 1} of {len(pictures)}"))
    for i in range(0, len(items), 4):
        group = items[i:i + 4]
        _save_sheet(group, out / f"frames_{i // 4 + 1}.jpg", (720, 900), min(2, len(group)), 88)
    return {"kind": "images", "count": len(pictures), "sizes": [list(p.size) for p in pictures],
            "look_all": _colour_and_light([np.array(p) for p in pictures]),
            "frames_shown": len(pictures), "frames_wanted": len(pictures)}


def main(shortcode, out):
    import cv2

    from core.media_store import MEDIA_DIR

    cv2.setNumThreads(1)
    videos, images = media_files(MEDIA_DIR / shortcode)
    if videos:
        measured = _measure_video(videos[0], out)
    elif images:
        measured = _measure_images(images, out)
    else:
        raise MeasureError("no video or picture is stored for this post")
    (out / "measured.json").write_text(json.dumps(measured))


if __name__ == "__main__":
    try:
        main(sys.argv[1], Path(sys.argv[2]))
    except Exception as e:
        sys.exit(str(e) or type(e).__name__)
