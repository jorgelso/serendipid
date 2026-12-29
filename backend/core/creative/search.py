"""
Search over the statements in the records, not only over posts: "text that
belongs to the scene" returns the moments where it happens.

Two lists are merged: statements that share words with the query (SQLite
FTS5) and statements close to it in meaning (the embedding model the app
already uses, shortened to 512 numbers). Without an OpenAI key the first one
works alone. Words with a minus in front exclude a post, and words in double
quotes must appear as written; both are done here, because embeddings do not
understand them.
"""

import re
import threading

import numpy as np

MODEL, SIZE = "text-embedding-3-small", 512
PRICE = 0.02  # USD per million tokens
AT_ONCE = 500
# Statements less similar than this are not a match.
MIN_SIMILARITY = 0.32
MATCHES_PER_POST = 3
# Words that nearly every statement contains. Skipped unless there is nothing else.
FILLER = set("a an and are as at be by for from how in into is it its of on or that the their this to was what "
             "when where which while who with".split())

_lock = threading.Lock()
_index = {"version": None, "ids": None, "vectors": None}


def unit(vectors):
    return vectors / np.maximum(np.linalg.norm(vectors, axis=-1, keepdims=True), 1e-9)


def embed_all(db, texts: list):
    """The vectors of up to AT_ONCE texts as float32 bytes, in order, or None without a key or an answer."""
    import requests

    from core.model_router import get_router

    key = get_router()._key("OPENAI_API_KEY")
    if not key:
        return None
    try:
        resp = requests.post("https://api.openai.com/v1/embeddings", timeout=60,
                             headers={"Authorization": f"Bearer {key}"},
                             json={"model": MODEL, "dimensions": SIZE, "input": texts})
        resp.raise_for_status()
        answer = resp.json()
    except (requests.RequestException, ValueError) as e:
        print(f"[WARNING]  Creative statements not indexed: {e}")
        return None
    db.log_creative_spend("index", MODEL, answer["usage"]["total_tokens"] * PRICE / 1e6, answer["usage"])
    return [np.asarray(e["embedding"], np.float32).tobytes() for e in sorted(answer["data"], key=lambda e: e["index"])]


def index_statements(db) -> None:
    """Embed the statements that have no vector yet. Best effort: what fails is tried again after the next analysis."""
    while rows := db.get_unindexed_statements(AT_ONCE):
        vectors = embed_all(db, [text for _, text in rows])
        if vectors is None:
            return
        db.save_statement_embeddings([(i, vector) for (i, _), vector in zip(rows, vectors)])


def _load_index(db):
    with _lock:
        version = db.statement_index_version()
        if _index["version"] != version:
            rows = db.get_statement_embeddings()
            _index.update(version=version, ids=[i for i, _ in rows],
                          vectors=unit(np.stack([np.frombuffer(b, np.float32) for _, b in rows])) if rows else None)
        return _index["ids"], _index["vectors"]


def parse_query(query: str) -> tuple:
    """(words to look for, phrases that must appear, words that must not)"""
    phrases = [p.strip() for p in re.findall(r'"([^"]+)"', query) if p.strip()]
    rest = re.sub(r'"[^"]*"', " ", query)
    excluded = re.findall(r"(?:^|\s)-(\w[\w'-]*)", rest)
    rest = re.sub(r"(?:^|\s)-\w[\w'-]*", " ", rest)
    words = re.findall(r"\w+", rest)
    return [w for w in words if w.lower() not in FILLER] or words, phrases, excluded


def _quoted(words) -> str:
    return " OR ".join('"' + w.replace('"', "") + '"' for w in words)


def embedder(db):
    """The `embed` that search() takes. Vectors of earlier queries are reused."""
    from core.model_router import get_router

    return lambda text: db.get_cached_query_embedding(text) or get_router().generate_embedding(text)


def search(db, query: str, embed) -> list:
    """[{shortcode, matches: [statement]}], best first. `embed(text)` returns
    the query's vector, or None when embeddings are not available."""
    words, phrases, excluded = parse_query(query)
    ranked = []
    if words or phrases:
        ranked.append(db.match_statements(_quoted(words + phrases)))
    ids, vectors = _load_index(db)
    # The whole query for the meaning: "text on the wall" is not "text wall".
    vector = embed(re.sub(r'(?:^|\s)-\w[\w\'-]*|"', " ", query).strip()) if vectors is not None and (words or phrases) else None
    if vector is not None:
        similarity = vectors @ unit(np.asarray(vector, np.float32)[:SIZE])
        best = np.argsort(-similarity)[:200]
        ranked.append([ids[i] for i in best if similarity[i] >= MIN_SIMILARITY])

    # Reciprocal rank fusion: a statement high on both lists comes first.
    scores = {}
    for result in ranked:
        for place, i in enumerate(result):
            scores[i] = scores.get(i, 0) + 1 / (60 + place)
    statements = db.get_searchable_statements(sorted(scores, key=lambda i: -scores[i]))

    must = [{s["shortcode"] for s in db.get_searchable_statements(db.match_statements(_quoted([p]), 5000)).values()}
            for p in phrases]
    never = ({s["shortcode"] for s in db.get_searchable_statements(db.match_statements(_quoted(excluded), 5000)).values()}
             if excluded else set())
    posts = {}
    for i in sorted(statements, key=lambda i: -scores[i]):
        s = statements[i]
        if s["shortcode"] in never or any(s["shortcode"] not in m for m in must):
            continue
        matches = posts.setdefault(s["shortcode"], [])
        if len(matches) < MATCHES_PER_POST:
            matches.append({k: s[k] for k in ("kind", "text", "basis", "place")})
    return [{"shortcode": sc, "matches": matches} for sc, matches in posts.items()]
