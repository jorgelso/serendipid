"""
Finds where new shots start in a decoded clip (a list of small RGB frames).

A cut is a sudden jump that also changes the structure of the picture. A lamp
going on, a colour grade switching or a title appearing is not one. A fast
camera move jumps too, usually several times in a row, so jumps in a quick run
are checked again with the two pictures lined up. Some moves still get through:
the lists are shown as measured, never as exact.
"""

import cv2
import numpy as np

# Jump sizes, in the mean HSV difference of _scores(): below LOW is never a
# cut, from HARD on always a candidate, in between only when it is RATIO times
# larger than its neighbours.
LOW, HARD, RATIO = 9, 27, 4
# Share of the picture that must have a new structure.
FULL, PART = .6, .15
# Cuts this many frames apart are a quick run: a montage, or one camera move.
RUN = 8


def _active(frames):
    """Slices that crop bars which stay black for the whole clip."""
    lit = np.max(np.stack(frames[::max(1, len(frames) // 60)]).max(-1), 0) > 40
    rows, cols = np.where(lit.mean(1) > .1)[0], np.where(lit.mean(0) > .1)[0]
    if not len(rows) or not len(cols):
        return slice(None), slice(None)
    top, bottom, left, right = rows[0], rows[-1] + 1, cols[0], cols[-1] + 1
    if (bottom - top) * (right - left) < .15 * lit.size:
        return slice(None), slice(None)
    return slice(top, bottom), slice(left, right)


def _scores(frames):
    """How much each frame differs from the one before it."""
    ys, xs = _active(frames)
    scores, before = np.zeros(len(frames)), None
    for i, frame in enumerate(frames):
        hsv = cv2.cvtColor(frame[ys, xs], cv2.COLOR_RGB2HSV).astype(np.float32)
        hsv[..., 1] *= np.minimum(1, hsv[..., 2] / 64)  # the colour of near-black pixels is noise
        if before is not None:
            hue = np.abs(hsv[..., 0] - before[..., 0])
            hue = np.minimum(hue, 180 - hue) * np.minimum(1, np.minimum(hsv[..., 1], before[..., 1]) / 64)
            scores[i] = (hue.mean() + np.abs(hsv[..., 1] - before[..., 1]).mean()
                         + np.abs(hsv[..., 2] - before[..., 2]).mean()) / 3
        before = hsv
    return scores, (ys, xs)


def _edges(frame):
    grey = cv2.GaussianBlur(cv2.cvtColor(frame, cv2.COLOR_RGB2GRAY).astype(np.float32), (0, 0), 1.2)
    edge = np.hypot(cv2.Sobel(grey, cv2.CV_32F, 1, 0), cv2.Sobel(grey, cv2.CV_32F, 0, 1))
    edge = cv2.GaussianBlur(np.sqrt(edge), (0, 0), 1.5)
    return edge - edge.mean()


def _changed(a, b, rows=8, cols=5):
    """Share of the picture whose colour changed and whose structure is different, judged block by block."""
    edges_a, edges_b = _edges(a), _edges(b)
    diff = np.abs(a.astype(np.float32) - b).mean(-1)
    height, width = diff.shape
    changed = used = 0
    for r in range(rows):
        for c in range(cols):
            block = (slice(r * height // rows, (r + 1) * height // rows), slice(c * width // cols, (c + 1) * width // cols))
            u, v = edges_a[block] - edges_a[block].mean(), edges_b[block] - edges_b[block].mean()
            power_u, power_v = float((u * u).mean()), float((v * v).mean())
            strongest = max(power_u, power_v)
            used += strongest >= .25  # empty margins do not count
            if diff[block].mean() < 8 or strongest < .25:
                continue  # nothing changed here, or only a flat colour did
            changed += (min(power_u, power_v) < .05 * strongest
                        or float((u * v).mean()) / np.sqrt(power_u * power_v) < .5)
    return changed / max(used, .3 * rows * cols)


def _moved(a, b):
    """True if b is the same picture as a, only shifted, turned or a little larger or smaller."""
    grey_a, grey_b = (cv2.cvtColor(x, cv2.COLOR_RGB2GRAY) for x in (a, b))
    height, width = grey_a.shape
    (x, y), _ = cv2.phaseCorrelate(np.float32(grey_a), np.float32(grey_b), cv2.createHanningWindow((width, height), cv2.CV_32F))
    guesses = [np.float32([[1, 0, x], [0, 1, y]])]
    points = cv2.goodFeaturesToTrack(grey_a, 200, .01, 4)
    if points is not None and len(points) >= 12:
        found, status, _ = cv2.calcOpticalFlowPyrLK(grey_a, grey_b, points, None, winSize=(21, 21), maxLevel=3)
        ok = status.ravel() == 1
        if ok.sum() >= 12:
            guesses.append(cv2.estimateAffinePartial2D(points[ok], found[ok], ransacReprojThreshold=2)[0])
    for matrix in guesses:
        if matrix is None or not .7 < np.hypot(matrix[0, 0], matrix[1, 0]) < 1.4:
            continue
        seen = cv2.warpAffine(np.full((height, width), 255, np.uint8), matrix, (width, height)) > 250
        if seen.mean() >= .5 and _changed(cv2.warpAffine(a, matrix, (width, height)) * seen[..., None], b * seen[..., None]) < PART:
            return True
    return False


def find_cuts(frames):
    """(full cuts, changes of part of the picture, number of jumps that were neither), as frame numbers."""
    scores, (ys, xs) = _scores(frames)
    n = len(frames)
    full, part, rejected = [], [], 0
    for i in range(1, n):
        near = np.r_[scores[max(1, i - 5):i], scores[i + 1:i + 6]]
        base = max(1.0, float(np.median(near)) if len(near) else 1.0)
        if not (scores[i] >= HARD or (scores[i] >= LOW and scores[i] >= RATIO * base)):
            continue
        before = frames[i - 1][ys, xs]
        after = [frames[j][ys, xs] for j in range(i, min(i + 6, n))]
        now = _changed(before, after[0])
        # The old picture returns within five frames: that was a flash.
        back = min([_changed(before, frame) for frame in after[1:]] or [1])
        last = max(full[-1:] + part[-1:] + [-9])
        if now < PART or back < PART / 2 or not 2 < i < n - 3 or i - last <= 1:
            rejected += 1
        else:
            (full if now >= FULL else part).append(i)
    moves = {i for before, i, after in zip([-RUN - 1] + full, full, full[1:] + [n + RUN + 1])
             if min(i - before, after - i) <= RUN and _moved(frames[i - 1][ys, xs], frames[i][ys, xs])}
    return [i for i in full if i not in moves], part, rejected + len(moves)
