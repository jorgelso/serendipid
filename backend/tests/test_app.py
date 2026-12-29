"""The assembled FastAPI app: startup, routing, error handling and backup round trips."""

import threading

import pytest
from fastapi.testclient import TestClient

import api
import api_common

from .conftest import make_post


@pytest.fixture(scope="module")
def client():
    # No `with`: the lifespan (queue worker, batch checks) is not started.
    return TestClient(api.app, raise_server_exceptions=False)


@pytest.fixture(scope="module")
def auth():
    return {"X-API-Key": api_common.current_api_token()}


def test_importing_the_app_starts_no_background_work():
    assert api_common._background_started is False
    assert not [t for t in threading.enumerate() if "queue" in t.name.lower()]


def test_every_route_group_is_mounted(client):
    paths = set(client.get("/openapi.json").json()["paths"])
    for path in ("/analyze", "/recent", "/search/semantic", "/boards", "/collections", "/export", "/import",
                 "/study-guide", "/chat/threads", "/eloquence/score", "/followers/snapshots",
                 "/settings/ai-providers", "/queue/attention", "/ping"):
        assert path in paths, path


def test_literal_routes_are_not_shadowed_by_parameter_routes():
    """Routers are mounted in sequence, so a `/x/{id}` route registered
    before a literal `/x/something` would swallow it."""
    import re

    def flat(routes):
        for route in routes:
            if hasattr(route, "original_router"):
                yield from flat(route.original_router.routes)
            else:
                yield route

    seen = []
    for route in flat(api.app.routes):
        methods = set(getattr(route, "methods", None) or ())
        for earlier_path, earlier_methods in seen:
            if "{" not in earlier_path or not (methods & earlier_methods) or earlier_path == route.path:
                continue
            pattern = re.sub(r"\{[^/}]+:path\}", ".+", earlier_path)
            pattern = re.sub(r"\{[^/}:]+\}", "[^/]+", pattern)
            assert not re.fullmatch(pattern, route.path), f"{route.path} is shadowed by {earlier_path}"
        seen.append((route.path, methods))


def test_auth_is_required(client, auth):
    assert client.get("/ping").status_code == 200
    assert client.get("/recent").status_code == 401
    assert client.get("/recent", headers=auth).status_code == 200


def test_unhandled_error_is_a_json_500_with_the_message(client, auth, monkeypatch):
    def boom(*args, **kwargs):
        raise RuntimeError("kaboom")

    monkeypatch.setattr(api_common.db, "get_stats", boom)
    response = client.get("/stats", headers=auth)
    assert response.status_code == 500
    assert response.json() == {"detail": "kaboom"}


def test_token_reset_takes_effect_in_every_route_module(client, auth, monkeypatch):
    import routes.data

    monkeypatch.setattr(routes.data, "write_token", lambda token: None)  # leave token.txt alone
    old = api_common.current_api_token()
    try:
        new = client.post("/reset/api-token", headers=auth).json()["new_token"]
        assert client.get("/queue-status", headers=auth).status_code == 401
        assert client.get("/queue-status", headers={"X-API-Key": new}).status_code == 200
    finally:
        api_common.set_api_token(old)


def test_export_then_import_restores_every_column(client, auth, db):
    codes = [make_post(db, f"BACKUP{i}", importance=4, importance_reason="useful", caption="cap",
                       date_saved="2026-04-04T00:00:00", embedding=[0.1, 0.2, 0.3], model_used="m",
                       analyzers_current=True, visual_failed=(i == 0)) for i in range(3)]
    db.update_post(codes[0], {"enjoyment_rating": "loved", "should_revisit": True})
    conn = db._conn
    before = {c: dict(conn.execute("SELECT * FROM analyses WHERE shortcode=?", (c,)).fetchone()) for c in codes}
    vectors = {r["shortcode"]: r["embedding"] for r in db.get_all_embeddings()}
    assert all(vectors[c] == [0.1, 0.2, 0.3] for c in codes)

    payload = client.get("/export", headers=auth).json()
    posts = [p for p in payload["posts"] if p["shortcode"] in codes]
    assert len(posts) == 3
    for code in codes:
        db.hard_delete_post(code)

    response = client.post("/import?mode=merge", headers=auth, json={"posts": posts, "collections": []})
    assert response.status_code == 200, response.text

    for code in codes:
        after = dict(conn.execute("SELECT * FROM analyses WHERE shortcode=?", (code,)).fetchone())
        changed = [k for k in before[code] if before[code][k] != after[k] and k != "updated_at"]
        assert changed == [], f"{code}: lost {changed}"
    vectors = {r["shortcode"]: r["embedding"] for r in db.get_all_embeddings()}
    assert all(vectors[c] == [0.1, 0.2, 0.3] for c in codes), "embeddings lost in the round trip"


def test_vision_failed_route_lists_only_flagged_posts(client, auth, db):
    make_post(db, "VFROUTE1", visual_analysis="", visual_failed=True)
    make_post(db, "VFROUTE2", visual_failed=False)
    body = client.get("/vision-failed", headers=auth).json()
    codes = [p["shortcode"] for p in body["data"]]
    assert "VFROUTE1" in codes and "VFROUTE2" not in codes
    assert "visual_analysis" not in body["data"][0]  # light columns only
    assert client.get("/vision-failed").status_code == 401


def test_known_shortcodes_route_splits_saved_deleted_and_new(client, auth, db):
    make_post(db, "KNOWN1")
    make_post(db, "KNOWN2")
    db.delete_post("KNOWN2")
    body = client.post(
        "/instagram-export/known", headers=auth,
        json={"shortcodes": ["KNOWN1", "KNOWN2", "NEVERSEEN", "KNOWN1"]},
    ).json()
    assert body["saved"] == ["KNOWN1"] and body["deleted"] == ["KNOWN2"]
    assert client.post("/instagram-export/known", json={"shortcodes": []}).status_code == 401


def test_recommendation_impressions_are_one_per_post_per_day_and_dev_is_kept_apart(client, auth, db):
    make_post(db, "SHOWN1")
    make_post(db, "SHOWN2")
    url = "/recommendations/impressions"
    assert client.post(url, headers=auth, json={"shortcodes": ["SHOWN1", "SHOWN2", "SHOWN1"]}).json()["recorded"] == 2
    assert client.post(url, headers=auth, json={"shortcodes": ["SHOWN1"]}).json()["recorded"] == 0
    assert client.post(url, headers={**auth, "X-Client-Env": "dev"}, json={"shortcodes": ["DEVONLY"]}).json()["recorded"] == 1
    # The rediscovery page keeps its own count of the same post.
    assert client.post(url, headers=auth, json={"shortcodes": ["SHOWN1"], "surface": "rediscovery"}).json()["recorded"] == 1
    rows = client.get(url, headers=auth).json()["data"]
    codes = [row["shortcode"] for row in rows if row["surface"] == "home"]
    assert [row["shortcode"] for row in rows if row["surface"] == "rediscovery"] == ["SHOWN1"]
    assert sorted(c for c in codes if c.startswith("SHOWN")) == ["SHOWN1", "SHOWN2"]
    assert "DEVONLY" not in codes
    assert client.get(url).status_code == 401


def test_import_rejects_bad_input_with_400(client, auth):
    assert client.post("/import?mode=nope", headers=auth, json={"posts": []}).status_code == 400
    assert client.post("/import?mode=merge", headers=auth, json={"posts": "not a list"}).status_code == 400


def test_replace_import_that_fails_removes_nothing(client, auth, db, monkeypatch):
    make_post(db, "SURVIVOR")
    total = db.get_total_count()
    posts = [p for p in client.get("/export", headers=auth).json()["posts"] if p["shortcode"].startswith("BACKUP")]

    real, calls = db.save_analysis, {"n": 0}

    def fails_on_second(*args, **kwargs):
        calls["n"] += 1
        return False if calls["n"] == 2 else real(*args, **kwargs)

    monkeypatch.setattr(db, "save_analysis", fails_on_second)
    response = client.post("/import?mode=replace", headers=auth, json={"posts": posts, "collections": []})

    assert response.status_code == 500
    assert db.get_total_count() == total
    assert db.check_cache("SURVIVOR") is not None


def test_force_reanalyze_keeps_the_post_until_the_new_analysis_lands(client, auth, db, monkeypatch):
    """Force used to delete the post first, so a failed re-analysis lost it."""
    import routes.analysis as analysis

    code = make_post(db, "FORCE1")
    db.update_post(code, {"enjoyment_rating": "loved"})
    seen = {}

    async def fake_run(shortcode, url, *args, **kwargs):
        seen["force"] = kwargs.get("force")
        seen["still_there"] = db.check_cache(shortcode) is not None
        from fastapi import HTTPException
        raise HTTPException(status_code=500, detail="download failed")

    monkeypatch.setattr(analysis, "_run_or_queue_analysis", fake_run)
    response = client.post("/analyze", headers=auth,
                           json={"url": f"https://www.instagram.com/reel/{code}/", "force": True})

    assert response.status_code == 500
    assert seen == {"force": True, "still_there": True}
    assert db.check_cache(code)["enjoyment_rating"] == "loved"


def test_eloquence_candidates_can_be_hand_picked_or_rejected(client, auth, db, monkeypatch):
    import score_eloquence
    from routes import eloquence

    speech = "Every generation inherits questions that earlier ones left unanswered. " * 20
    for sc in ("ELOQ1", "ELOQ2", "ELOQ3"):
        make_post(db, sc, audio_transcription=speech)

    def listed():
        return set(client.get("/eloquence/candidates", headers=auth).json()["shortcodes"])

    assert {"ELOQ1", "ELOQ2", "ELOQ3"} <= listed()

    # Rejecting an unscored post stores a verdict but is not an AI correction.
    res = client.post("/eloquence/override", headers=auth, json={"shortcodes": ["ELOQ1"]})
    assert res.json()["updated"] == ["ELOQ1"]
    assert db.check_cache("ELOQ1")["is_eloquent"] == 0
    assert "ELOQ1" not in {o["shortcode"] for o in db.get_eloquence_overrides()}
    assert "ELOQ1" not in listed()

    scored, release, done = [], threading.Event(), threading.Event()

    def fake_run(_db, candidates, on_result=None):
        scored.extend(c["shortcode"] for c in candidates)
        release.wait(5)
        done.set()

    monkeypatch.setattr(score_eloquence, "run_immediate", fake_run)
    monkeypatch.setattr(eloquence, "_eloquence_score_job", None)
    # ELOQ1 is no longer a candidate, so it is ignored.
    res = client.post("/eloquence/score", headers=auth, json={"shortcodes": ["ELOQ2", "ELOQ1"]})
    try:
        assert res.status_code == 200
        assert res.json()["data"]["total"] == 1
        assert "ELOQ2" not in listed()  # held by the running job
        assert "ELOQ3" in listed()
    finally:
        release.set()
    assert done.wait(5)
    assert scored == ["ELOQ2"]

    assert client.post("/eloquence/score", headers=auth, json={"shortcodes": []}).status_code == 400


def test_eloquent_creators_skip_the_model_but_not_a_rejection(db, monkeypatch):
    import score_eloquence
    from core import app_config, model_router

    speech = "Every generation inherits questions that earlier ones left unanswered. " * 20
    for sc, user in (("ELOC1", "Good.Speaker"), ("ELOC2", "good.speaker"), ("ELOC3", "someone_else")):
        make_post(db, sc, username=user, audio_transcription=speech)
    monkeypatch.setattr(app_config, "eloquent_creators", lambda: {"good.speaker"})
    asked, submitted = [], []

    class Router:
        def _openai_text(self, model, prompt):
            asked.append(model)
            return "VERDICT: NO\nTUTORIAL: NO\nRATIONALE: plain."

        def build_batch_chat_request(self, shortcode, prompt, model_id):
            return shortcode

        def submit_openai_batch(self, requests, endpoint):
            submitted.extend(requests)
            return "batch-1"

    monkeypatch.setattr(model_router, "get_router", lambda: Router())
    assert db.override_eloquence_not_eloquent("ELOC2") == "rejected_unscored"

    def rows():
        return [r for r in db.get_posts_for_eloquence_scoring(100, include_scored=True) if r["shortcode"].startswith("ELOC")]

    counts = score_eloquence.run_immediate(db, rows())
    assert counts == {"eloquent": 1, "not_eloquent": 2, "failed": 0}
    assert len(asked) == 1  # only the other creator's post
    assert db.check_cache("ELOC1")["is_eloquent"] == 1
    assert "eloquent_creators" in db.check_cache("ELOC1")["eloquence_rationale"]
    assert db.check_cache("ELOC2")["is_eloquent"] == 0  # a person's rejection stands

    assert score_eloquence.run_batch(db, rows()) == {"submitted": 1, "batch_jobs": 1}
    assert submitted == ["ELOC3"]
    db.delete_eloquence_batch_job("ELOC3")


def test_eloquent_creators_config_key_ignores_case_and_at_sign(monkeypatch):
    from core import app_config

    cfg = app_config.validate({"eloquent_creators": ["@Good.Speaker", " other "]})
    monkeypatch.setattr(app_config, "_cache", {**app_config.get(), **cfg})
    assert app_config.eloquent_creators() == {"good.speaker", "other"}


def test_ignored_posts_are_neither_and_are_never_scored_again(client, auth, db):
    speech = "Every generation inherits questions that earlier ones left unanswered. " * 20
    for sc in ("ELIG1", "ELIG2"):
        make_post(db, sc, audio_transcription=speech)
    db.update_eloquence("ELIG2", True, "Strong cadence.", is_tutorial=False)
    db.approve_eloquence("ELIG2")

    assert client.post("/eloquence/ignore", json={"shortcodes": ["ELIG1"]}).status_code == 401
    assert client.post("/eloquence/ignore", headers=auth, json={"shortcodes": []}).status_code == 400
    body = client.post("/eloquence/ignore", headers=auth, json={"shortcodes": ["ELIG1", "ELIG2", "NOPE"]}).json()
    assert body["ignored"] == ["ELIG1", "ELIG2"] and body["not_found"] == ["NOPE"]

    post = db.check_cache("ELIG2")
    assert (post["is_eloquent"], post["eloquence_reviewed"], post["eloquence_ignored"]) == (None, None, 1)
    assert "Strong cadence." in post["eloquence_rationale"]  # the old verdict stays readable
    assert not {"ELIG1", "ELIG2"} & {o["shortcode"] for o in db.get_eloquence_overrides()}

    for force in ("false", "true"):
        listed = client.get(f"/eloquence/candidates?force={force}", headers=auth).json()["shortcodes"]
        assert not {"ELIG1", "ELIG2"} & set(listed)
    # A verdict from a batch submitted before the post was ignored.
    assert db.update_eloquence("ELIG1", True, "late", is_tutorial=False) is False
    assert db.check_cache("ELIG1")["is_eloquent"] is None
    # A re-analysis keeps the mark; an explicit rejection replaces it.
    make_post(db, "ELIG1", audio_transcription=speech)
    assert db.check_cache("ELIG1")["eloquence_ignored"] == 1
    assert db.override_eloquence_not_eloquent("ELIG1") == "rejected_unscored"
    assert db.check_cache("ELIG1")["eloquence_ignored"] is None


def importance_of(db, shortcode):
    post = db.check_cache(shortcode)
    return tuple(post[k] for k in ("importance", "importance_source", "ai_importance", "importance_model"))


def test_manual_importance_wins_and_keeps_the_models_score(client, auth, db):
    make_post(db, "IMP1", importance=2, importance_reason="thin", importance_model="model-a")
    assert importance_of(db, "IMP1") == (2, "ai", 2, "model-a")

    def put(value):
        return client.put("/post/IMP1", headers=auth, json={"importance": value}).status_code

    assert put(5) == 200
    assert importance_of(db, "IMP1") == (5, "manual", 2, "model-a")
    for bad in (0, 6, "4", 3.5, True):
        assert put(bad) == 400
    assert put(4) == 200  # a second edit doesn't replace the model's score
    assert importance_of(db, "IMP1") == (4, "manual", 2, "model-a")

    # Both ways a model re-scores a post.
    make_post(db, "IMP1", importance=3, importance_model="model-b")
    assert importance_of(db, "IMP1") == (4, "manual", 3, "model-b")
    make_post(db, "IMP1")  # a save without a score changes nothing
    assert importance_of(db, "IMP1") == (4, "manual", 3, "model-b")
    db.update_importance("IMP1", 1, "meme", "model-c")
    assert importance_of(db, "IMP1") == (4, "manual", 1, "model-c")

    assert put(None) == 200
    assert importance_of(db, "IMP1") == (1, "ai", 1, "model-c")
    db.update_importance("IMP1", 2, "ok", "model-d")
    assert importance_of(db, "IMP1") == (2, "ai", 2, "model-d")
    assert client.put("/post/NOPE", headers=auth, json={"importance": 3}).status_code == 404


def test_manual_importance_on_unscored_and_unlabelled_posts(client, auth, db):
    make_post(db, "IMP2")
    client.put("/post/IMP2", headers=auth, json={"importance": 3})
    assert importance_of(db, "IMP2") == (3, "manual", None, None)
    client.put("/post/IMP2", headers=auth, json={"importance": None})
    assert importance_of(db, "IMP2") == (None, None, None, None)

    # Rows scored before importance_source existed.
    for sc in ("IMP3", "IMP4"):
        make_post(db, sc, importance=4)
        db._conn.execute("UPDATE analyses SET importance_source = NULL, ai_importance = NULL WHERE shortcode = ?", (sc,))
    db._conn.commit()
    client.put("/post/IMP3", headers=auth, json={"importance": 1})
    db.run_startup_maintenance()
    assert importance_of(db, "IMP3") == (1, "manual", 4, None)
    assert importance_of(db, "IMP4") == (4, "ai", 4, None)


def test_backup_restores_manual_importance_and_ignored_flag(client, auth, db):
    make_post(db, "IMP5", importance=2, importance_model="model-a")
    db.set_manual_importance("IMP5", 5)
    db.ignore_eloquence("IMP5")
    exported = next(p for p in client.get("/export", headers=auth).json()["posts"] if p["shortcode"] == "IMP5")
    db.hard_delete_post("IMP5")

    def restore(post):
        res = client.post("/import?mode=merge", headers=auth, json={"posts": [post], "collections": []})
        assert res.status_code == 200, res.text

    restore(exported)
    assert importance_of(db, "IMP5") == (5, "manual", 2, "model-a")
    assert db.check_cache("IMP5")["eloquence_ignored"] == 1

    # A backup from before the source was recorded.
    db.hard_delete_post("IMP5")
    restore({k: v for k, v in exported.items() if k not in ("importance_source", "ai_importance", "importance_model")})
    assert importance_of(db, "IMP5") == (5, "ai", 5, None)


def test_importance_records_the_model_that_answered(monkeypatch, router_module):
    router = router_module.ModelRouter()
    monkeypatch.setattr(router, "_is_available", lambda key: True)
    monkeypatch.setattr(router_module, "preferred_provider", lambda: "anthropic")
    monkeypatch.setattr(router, "_anthropic_text", lambda model, prompt: "4: good")
    monkeypatch.setattr(router, "_openai_text", lambda model, prompt: "3: fine")
    router.generate_importance_text("p")
    assert router.last_importance_model == router_module.ANTHROPIC_TEXT_MODEL

    monkeypatch.setattr(router_module, "preferred_provider", lambda: None)
    router.generate_importance_text("p")
    assert router.last_importance_model == router_module.IMPORTANCE_MODEL
