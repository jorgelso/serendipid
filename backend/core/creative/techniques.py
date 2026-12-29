"""
Shared names for techniques. The look step names each technique in its own
words, so one technique has many names. techniques.json lists the shared
names with what they mean, by group.

A reader (a person or a model that read the statement) can give a statement
its shared name; name_new() names the others by comparing vectors: the three
nearest statements a reader named and the nearest meanings vote. No model is
called. When the vote is not clear, the statement stays without a name and is
tried again when there are more examples. Measured on 1,860 statements: 81%
of the names given are the reader's, and two readers agree on 83%.

A post "teaches" a technique when someone who wants to learn it would be glad
to be sent there. Most techniques in a tutorial are only used in it, so the
rule is strict: against 575 notes read for this, 79% of what it lets through
is right and it finds 64% of what there is.
"""

import json
from pathlib import Path

import numpy as np

from core.creative import search

GROUPS = json.loads(Path(__file__).with_name("techniques.json").read_text(encoding="utf-8"))
MEANINGS = {name: what for group in GROUPS.values() for name, what in group.items()}
# How a reel is presented rather than what it is about. A tutorial has
# captions; that does not make it a tutorial about captions.
FORM = GROUPS["Showing and teaching"]

NEAREST_EXAMPLES, NEAREST_MEANINGS = 3, 5
MIN_SHARE = 0.38        # of the votes, for the winner
MIN_SIMILARITY = 0.58   # to a meaning, while no reader named anything
# Between a technique a tutorial teaches and one of its steps, and its summary in one line.
MIN_STEP_SIMILARITY, MIN_SUBJECT_SIMILARITY = 0.5, 0.45
# Between two notes under the same name, for one to explain the other. A name can cover different things.
MIN_TEACHER_SIMILARITY = 0.53
TEACHERS = 3


def _matrix(vectors: list):
    return search.unit(np.stack([np.frombuffer(v, np.float32) for v in vectors]))


def _meanings(db):
    """(names, vectors) of the shared names, or None when they cannot be embedded."""
    known = db.get_technique_meanings()
    new = [name for name, what in MEANINGS.items() if known.get(name, ("",))[0] != what]
    if new:
        vectors = search.embed_all(db, [f"{name}: {MEANINGS[name]}" for name in new])
        if vectors is None:
            return None
        db.save_technique_meanings([(name, MEANINGS[name], v) for name, v in zip(new, vectors)])
        known = db.get_technique_meanings()
    return list(MEANINGS), _matrix([known[name][1] for name in MEANINGS])


def _choose(vector, names, meanings, labels, examples) -> str:
    """The shared name with the clearest vote, '' when "none fits" wins, None when the vote is not clear."""
    close = meanings @ vector
    if examples is None:
        best = int(np.argmax(close))
        return names[best] if close[best] >= MIN_SIMILARITY else None
    votes = {}
    # A meaning counts twice, and closeness much more than being on the list.
    for similarity, options, count, weight in ((examples @ vector, labels, NEAREST_EXAMPLES, 1),
                                               (close, names, NEAREST_MEANINGS, 2)):
        for i in np.argsort(-similarity)[:count]:
            votes[options[i]] = votes.get(options[i], 0) + weight * max(float(similarity[i]), 0) ** 4
    winner = max(votes, key=votes.get)
    return winner if votes[winner] >= MIN_SHARE * sum(votes.values()) else None


def name_new(db) -> int:
    """Name the technique statements that have no shared name yet. Returns how many got one."""
    statements = db.get_unnamed_techniques()
    if not statements or (known := _meanings(db)) is None:
        return 0
    given = [(name, vector) for name, vector in db.get_technique_examples() if not name or name in MEANINGS]
    labels, examples = [name for name, _ in given], _matrix([v for _, v in given]) if given else None
    about, rows = {}, []
    for s, vector in zip(statements, _matrix([s["embedding"] for s in statements])):
        name = _choose(vector, *known, labels, examples)
        if not name:
            continue
        teaches = False
        if s["role"] == "tutorial" and name not in FORM:
            if s["shortcode"] not in about:
                about[s["shortcode"]] = [db.get_embeddings_of(s["shortcode"], kind) for kind in ("step", "one_line")]
            teaches = all(found and float((_matrix(found) @ vector).max()) >= least for found, least in
                          zip(about[s["shortcode"]], (MIN_STEP_SIMILARITY, MIN_SUBJECT_SIMILARITY)))
        rows.append((s["id"], name, teaches))
    db.save_technique_names(rows, "app")
    return len(rows)


def overview(db) -> list:
    """[{group, techniques: [{name, what, posts, taught}]}] of the names in use, most posts first."""
    counts = db.count_techniques()
    groups = [{"group": group, "techniques": sorted(
        ({"name": n, "what": what, "posts": counts[n][0], "taught": counts[n][1]} for n, what in names.items() if n in counts),
        key=lambda t: (-t["posts"], t["name"]))} for group, names in GROUPS.items()]
    return [g for g in groups if g["techniques"]]


def of_post(db, shortcode: str) -> list:
    """[{text, name, posts, teachers}] for the post's statements with a shared
    name: how many posts of the library share it, this one included, and the
    other posts that teach it, the closest first."""
    named = db.get_named_techniques()
    found = []
    for own in (n for n in named if n["shortcode"] == shortcode):
        same = [n for n in named if n["technique"] == own["technique"]]
        teaching = [n for n in same if n["teaches"] and n["shortcode"] != shortcode and n["embedding"]]
        if teaching and own["embedding"]:
            similarity = _matrix([n["embedding"] for n in teaching]) @ _matrix([own["embedding"]])[0]
            teaching = [teaching[i] for i in np.argsort(-similarity) if similarity[i] >= MIN_TEACHER_SIMILARITY]
        else:
            teaching = []
        found.append({"text": own["text"], "name": own["technique"], "posts": len({n["shortcode"] for n in same}),
                      "teachers": list(dict.fromkeys(n["shortcode"] for n in teaching))[:TEACHERS]})
    return found
