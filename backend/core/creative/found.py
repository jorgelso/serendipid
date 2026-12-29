"""
"Found for you": once a week at most three things the owner did not search
for. Counting and comparing only, on what is already stored, so it costs
nothing. A new set is made when the page is opened and the last one is a week
old; nothing runs by itself and nothing is ever sent as a notification.

Kinds of finds:
  teaches    a saved tutorial explains a technique of a work they like or saved lately
  across     one technique in works of several crafts
  forgotten  something saved long ago and never opened that goes with what they clearly like
  rising     a technique they save much more often lately

What was shown is remembered for good (creative_finds): nothing comes twice,
and a dismissed technique does not come back in another shape. When no
candidate is good enough there are fewer finds, or none.

The rules come from judging what the page would show, three times. Two posts
can share a technique's name and still have little in common, so the notes
about it are compared as well. Moods, themes, basic techniques and very common
ones made dull finds and are not used, nor is "nothing you saved explains
this". Without a post the owner clearly likes, "forgotten" was dull too.
"""

import math
from collections import Counter
from datetime import datetime, timedelta, timezone
from itertools import combinations
from typing import Dict, Iterator, List, Optional, Set

import numpy as np

from core.creative import search, taste, techniques

AT_ONCE, EVERY = 3, timedelta(days=7)
# How close two notes about one technique must be: for a tutorial to explain it, and to show posts side by side.
MIN_TEACHES, MIN_ALIKE, MIN_FORGOTTEN = 0.65, 0.45, 0.55
MAX_SHARE = 0.055                   # of the library: a technique in more posts than that surprises nobody
MIN_CRAFTS, MIN_WORKS = 3, 5
OLD, LATELY = timedelta(days=180), timedelta(days=45)
MIN_RARE = 8.0                      # bits, of everything two posts share
MIN_RISING, MIN_RISE = 5, 3.0       # posts lately, and how much more often than before
REST = timedelta(days=60)           # before a post or a technique may come back in another find
# A kind that was answered this often lately and kept less than one time in four takes a break.
ENOUGH_ANSWERS, MIN_KEPT, PAUSE = 8, 0.25, timedelta(days=180)
# Names that tell nobody anything, that stand for a whole craft, or that still cover too many different things.
BASIC = {"backlight", "borders and frames", "close-up", "fades and dissolves", "intercutting", "letterbox", "long take", "picture-in-picture",
         "rapid montage", "shallow depth of field", "warm grade", "varied shot sizes", "3D animation", "drawn animation", "motion graphics",
         "stop motion", "scrapbook journaling", "film photography", "handheld camera", "moving camera", "locked-off camera",
         "narration over montage", "mixed typefaces", "text placed in the scene", "turn in the story", "film grain",
         "scrapbook", "glow and diffusion", "glitch and color fringing"}
VIDEO = {"filmmaking", "editing", "motion_graphics", "animation", "vfx_3d"}
DRAWN = {"animation", "drawing_painting", "vfx_3d", "graphic_design"}


def _time(text) -> Optional[datetime]:
    try:
        when = datetime.fromisoformat(str(text).replace("Z", "+00:00"))
    except ValueError:
        return None
    return when if when.tzinfo else when.replace(tzinfo=timezone.utc)


class _Library:
    """What the finds are made from, read once."""

    def __init__(self, db, now: datetime):
        self.posts = {p["shortcode"]: p for p in db.get_creative_library() if p["role"]}
        self.likes, self.opened, self.now = taste.liked(db), db.get_opened_posts(), now
        self.saved = {sc: when for sc, text in db.get_saved_dates().items() if sc in self.posts and (when := _time(text))}
        self.common = Counter(n for p in self.posts.values() for n in p["looks"]["styles"])
        # {technique: {shortcode: vectors of its notes}}, and who teaches it
        self.notes: Dict[str, Dict[str, list]] = {}
        self.teachers: Dict[str, Set[str]] = {}
        for n in db.get_named_techniques():
            name = n["technique"]
            if n["shortcode"] in self.posts and n["embedding"] and name in techniques.MEANINGS and name not in techniques.FORM and name not in BASIC:
                self.notes.setdefault(name, {}).setdefault(n["shortcode"], []).append(np.frombuffer(n["embedding"], np.float32))
                if n["teaches"]:
                    self.teachers.setdefault(name, set()).add(n["shortcode"])
        self.notes = {name: {sc: search.unit(np.stack(vectors)) for sc, vectors in posts.items()}
                      for name, posts in self.notes.items() if len(posts) <= max(MAX_SHARE * len(self.posts), MIN_WORKS)}

    def craft(self, sc: str) -> str:
        return next(iter(self.posts[sc]["disciplines"]), "other")

    def styles(self, sc: str) -> Set[str]:
        return {n for n in self.posts[sc]["looks"]["styles"] if n not in BASIC and self.common[n] <= MAX_SHARE * len(self.posts)}

    def role(self, sc: str) -> str:
        return self.posts[sc]["role"]

    def like(self, sc: str) -> int:
        return self.likes.get(sc, 0)

    def is_new(self, sc: str) -> bool:
        return sc in self.saved and self.now - self.saved[sc] <= LATELY

    def alike(self, name: str, a: str, b: str) -> float:
        return float((self.notes[name][a] @ self.notes[name][b].T).max())

    def closest(self, name: str, posts: List[str]) -> List[str]:
        """The posts, the ones whose notes are most like all the others' first."""
        middle = np.sum([self.notes[name][sc].mean(axis=0) for sc in posts], axis=0)
        return sorted(posts, key=lambda sc: (-float((self.notes[name][sc] @ middle).max()), sc))

    def all_alike(self, name: str, posts: List[str]) -> float:
        return min((self.alike(name, a, b) for a, b in combinations(posts, 2)), default=0.0)


def _teaches(lib: _Library) -> Iterator[Dict]:
    for name, teachers in lib.teachers.items():
        for sc in lib.notes.get(name, ()):
            if lib.role(sc) not in ("work", "process") or not (lib.like(sc) > 1 or lib.is_new(sc)):
                continue
            for tutorial in teachers - {sc}:
                close = lib.alike(name, sc, tutorial)
                # A photo tutorial about light does not help with something drawn, and the other way round.
                if close >= MIN_TEACHES and (lib.craft(sc) in DRAWN) == (lib.craft(tutorial) in DRAWN):
                    yield {"key": tutorial, "technique": name, "posts": [sc, tutorial], "good": close, "facts": {"liked": lib.like(sc) > 1}}


def _across(lib: _Library) -> Iterator[Dict]:
    for name, posts in lib.notes.items():
        works, crafts = [sc for sc in posts if lib.role(sc) == "work"], {}
        for sc in lib.closest(name, works) if len(works) >= MIN_WORKS else ():
            if lib.craft(sc) != "other":
                crafts.setdefault(lib.craft(sc), sc)
        # Something other than video first: that is the part they would not expect.
        order = sorted(crafts, key=lambda craft: craft in VIDEO)[:4]
        while len(order) >= MIN_CRAFTS and lib.all_alike(name, [crafts[c] for c in order]) < MIN_ALIKE:
            order.pop()
        if len(order) >= MIN_CRAFTS and set(order) - VIDEO:
            shown = [crafts[c] for c in order]
            yield {"key": name, "technique": name, "posts": shown, "good": lib.all_alike(name, shown), "facts": {"works": len(works), "crafts": order}}


def _forgotten(lib: _Library) -> Iterator[Dict]:
    names = {sc: {n for n, posts in lib.notes.items() if sc in posts} | lib.styles(sc) for sc in lib.posts}
    count = Counter(n for have in names.values() for n in have)
    makes = [sc for sc in lib.posts if lib.role(sc) in ("work", "process")]
    old = [sc for sc in makes if sc in lib.saved and lib.now - lib.saved[sc] >= OLD and sc not in lib.opened and lib.like(sc) < 2]
    liked = [sc for sc in makes if lib.like(sc) > 1]
    for sc in old:
        best = None
        for other in liked:
            shared = sorted(names[sc] & names[other], key=lambda n: (count[n], n))
            # One technique they really share, and something else, so that it is not a coincidence.
            name = next((n for n in shared if {sc, other} <= lib.notes.get(n, {}).keys() and lib.alike(n, sc, other) >= MIN_FORGOTTEN), None)
            if name and len(shared) > 1:
                rare = sum(math.log2(len(lib.posts) / count[n]) for n in shared)
                best = max(best or (0,), (rare, other, name, [name, *(n for n in shared if n != name)][:3]))
        if best and best[0] >= MIN_RARE:
            yield {"key": sc, "technique": best[2], "posts": [sc, best[1]], "good": best[0],
                   "facts": {"saved": lib.saved[sc].isoformat(), "liked": True, "shared": best[3]}}


def _rising(lib: _Library) -> Iterator[Dict]:
    lately = {sc for sc in lib.saved if lib.is_new(sc)}
    before = lib.saved.keys() - lately
    if len(lately) < 20 or len(before) < 50:
        return
    for name, posts in lib.notes.items():
        new, earlier = [sc for sc in posts if sc in lately], sum(sc in before for sc in posts)
        # One is added so that something entirely new does not divide by zero.
        rise = (len(new) / len(lately)) / ((earlier + 1) / (len(before) + 1))
        if len(new) < MIN_RISING or rise < MIN_RISE:
            continue
        # The most alike, and among them those that show how first.
        shown = lib.closest(name, new)[:4]
        while len(shown) > 2 and lib.all_alike(name, shown) < MIN_ALIKE:
            shown.pop()
        if len(shown) > 2:
            yield {"key": f"{name}:{lib.now.year}", "technique": name, "posts": sorted(shown, key=lambda sc: lib.role(sc) == "work"), "good": rise,
                   "facts": {"lately": len(new), "of": len(lately), "before": earlier, "of_before": len(before)}}


KINDS = {"teaches": _teaches, "across": _across, "forgotten": _forgotten, "rising": _rising}


def candidates(db, now: datetime) -> List[Dict]:
    """Everything that could be shown now, best first within its kind."""
    shown, lib = db.get_creative_finds(), _Library(db, now)
    seen = {(f["kind"], f["key"]) for f in shown}
    resting = {x for f in shown if now - _time(f["created_at"]) < REST for x in (*f["posts"], f["technique"])}
    resting |= {f["technique"] for f in shown if f["answer"] == "dismissed"}
    found = []
    for kind, find in KINDS.items():
        answers = [f["answer"] for f in shown if f["kind"] == kind and f["answer"] and now - _time(f["created_at"]) < PAUSE]
        if len(answers) >= ENOUGH_ANSWERS and answers.count("kept") < MIN_KEPT * len(answers):
            continue
        for f in find(lib):
            if (kind, f["key"]) not in seen and not resting & {*f["posts"], f["technique"]}:
                found.append({**f, "kind": kind, "liked": max(map(lib.like, f["posts"]))})
    return sorted(found, key=lambda f: (-f["liked"], -f["good"], f["key"]))


def choose(found: List[Dict], shown: List[Dict]) -> List[Dict]:
    """At most three of different kinds, with no post or technique twice. Kinds that were not shown for longest go first."""
    last = {}
    for n, f in enumerate(shown):  # newest first
        last.setdefault(f["kind"], n)
    picked = []
    for kind in sorted(KINDS, key=lambda k: -last.get(k, len(shown) + 1)):
        used = {x for p in picked for x in (*p["posts"], p["technique"])}
        best = next((f for f in found if f["kind"] == kind and not used & {*f["posts"], f["technique"]}), None)
        if best and len(picked) < AT_ONCE:
            picked.append(best)
    return picked


def this_week(db, now: datetime = None) -> List[Dict]:
    """All finds, newest first, after making this week's when it is time."""
    now = now or datetime.now(timezone.utc)
    shown = db.get_creative_finds()
    if not shown or now - _time(shown[0]["created_at"]) >= EVERY:
        db.add_creative_finds(choose(candidates(db, now), shown), now.isoformat())
        shown = db.get_creative_finds()
    return shown
