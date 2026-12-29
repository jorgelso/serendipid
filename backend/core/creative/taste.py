"""
What the owner seems to like, as a short list of separate claims. Each claim
names the posts that speak for and against it, and only the owner's answer
turns it into something the app relies on. Nothing is learned in secret:
saving a post alone is not counted, because it does not say why.

Counting only. No model is called.
"""

import json
from typing import Dict, List

from core import app_config

KINDS = ("craft", "mood", "style", "theme", "technique")
# Too few liked posts say nothing; a claim needs this many of them.
MIN_LIKED, MIN_POSTS = 8, 3
# How much more often than in the whole Library.
MIN_LIFT = 1.6
MOST_CLAIMS = 8


def features(post: Dict) -> List[str]:
    """What a post of the Library has, as "kind:name"."""
    return [*(f"craft:{n}" for n in post["disciplines"]),
            *(f"{kind[:-1]}:{n}" for kind, names in post["looks"].items() for n in names),
            *(f"technique:{n}" for n in post["techniques"])]


def liked(db) -> Dict[str, int]:
    """{shortcode: how clearly the owner said so}. 3: marked as a reference or
    rated "loved". 2: rated "liked", chosen for a kept idea, shown in a kept find,
    or named under a claim they agree with or, until they refuse it, one taken
    from their own notes. 1: on a moodboard, which counts for order only."""
    return db.get_creative_liked(boards=app_config.creative_use_boards())


def claims(db) -> List[Dict]:
    """[{id, text, name, source, answer, posts, against}]: the claims that were
    answered or written down, then new ones the app has counted."""
    saved, library = db.get_creative_claims(), {p["shortcode"]: p for p in db.get_creative_library() if p["role"]}
    likes = [library[sc] for sc, level in liked(db).items() if level > 1 and sc in library]
    disliked = db.get_creative_disliked()
    having = {}
    for post in library.values():
        for name in features(post):
            having.setdefault(name, []).append(post["shortcode"])
    found = []
    if len(likes) >= MIN_LIKED:
        counts = {}
        for post in likes:
            for name in features(post):
                counts.setdefault(name, []).append(post["shortcode"])
        for name, posts in counts.items():
            lift = (len(posts) / len(likes)) / (len(having[name]) / len(library))
            if len(posts) >= MIN_POSTS and lift >= MIN_LIFT and name not in {c["name"] for c in saved}:
                found.append((lift * len(posts), {"id": None, "text": None, "name": name, "source": "app", "answer": None, "posts": posts,
                                                  "liked": len(likes), "library": len(having[name]), "of": len(library)}))
    found = [claim for _, claim in sorted(found, key=lambda f: (-f[0], f[1]["name"]))[:MOST_CLAIMS]]
    return [{**c, "against": [sc for sc in having.get(c["name"], []) if sc in disliked]} for c in [*saved, *found]]


def in_words(name: str) -> str:
    kind, _, what = name.partition(":")
    return what.replace("_", " ") + {"craft": "", "technique": " (technique)"}.get(kind, f" ({kind})")


def for_prompt(db) -> str:
    """What the owner confirmed or wrote themselves, for the model that writes ideas. Guesses are not passed on."""
    known = [c for c in db.get_creative_claims() if c["answer"] or c["source"] == "owner"]
    yes = [c["text"] or in_words(c["name"]) for c in known if c["answer"] != "no"]
    no = [c["text"] or in_words(c["name"]) for c in known if c["answer"] == "no"]
    return "".join(f"\n{label}: {json.dumps(names, ensure_ascii=False)}" for label, names in
                   (("They say they like", yes), ("They say this is not what they like", no)) if names)
