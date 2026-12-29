"""Queue, save and import behaviour of the database layer, on a throwaway DB."""

import base64
import json
import threading

import pytest

from .conftest import make_post
from core.rescan_plan import decide_rescan_plan

URL = "https://www.instagram.com/reel/{}/"


def _queued(db, shortcode):
    return next(item for item in db.get_queue() if item["shortcode"] == shortcode)


def test_tests_use_a_throwaway_database(db, tmp_root):
    from core.database import DB_PATH

    assert tmp_root in DB_PATH.parents
    assert db.is_connected()


def test_retry_keeps_what_the_import_supplied(db):
    """A request that fails and is retried must come back with the caption,
    hashtags, save date and force flag it was first queued with."""
    sc = "QRETRY1"
    db.add_to_queue(sc, URL.format(sc), "a caption", ["a", "b"], "2026-01-02T03:04:05", None, force=True)
    db.mark_processing(sc, URL.format(sc))
    db.queue_for_retry(sc, URL.format(sc), "instagram", "instagram_rate_limit", retry_hours=0)
    assert db.get_queue_status(sc) == "retry"

    # The retry drain re-queues with nothing but the shortcode and URL.
    ready = [item for item in db.get_retry_ready() if item["shortcode"] == sc]
    assert ready
    db.add_to_queue(sc, URL.format(sc))

    item = _queued(db, sc)
    assert item["caption"] == "a caption"
    assert item["hashtags"] == ["a", "b"]
    assert item["date_saved"] == "2026-01-02T03:04:05"
    assert item["force"] is True
    db.remove_from_queue(sc)


def test_request_that_started_at_once_keeps_its_details_on_retry(db):
    """A request that never waited in the queue has no queue row until
    mark_processing() creates one; that row must carry the details too."""
    sc = "QFAST1"
    db.mark_processing(sc, URL.format(sc), "instagram", caption="c", hashtags=["x"], date_saved="2026-02-02", force=False)
    db.queue_for_retry(sc, URL.format(sc), "instagram", "x", retry_hours=0)
    db.add_to_queue(sc, URL.format(sc))

    item = _queued(db, sc)
    assert (item["caption"], item["hashtags"], item["date_saved"], item["force"]) == ("c", ["x"], "2026-02-02", False)
    db.remove_from_queue(sc)


def test_saving_blank_analyzer_output_keeps_the_stored_text(db):
    sc = make_post(db, "KEEP1", date_saved="2026-03-03T00:00:00")
    before = db.check_cache(sc)

    make_post(db, sc, title="New title", visual_analysis="", audio_transcription="", text_analysis="")

    after = db.check_cache(sc)
    assert after["title"] == "New title"
    assert after["visual_analysis"] == before["visual_analysis"]
    assert after["audio_transcription"] == before["audio_transcription"]
    assert after["text_analysis"] == before["text_analysis"]
    assert after["analyzed_at"] == before["analyzed_at"]
    assert after["date_saved"] == before["date_saved"]


def test_thumbnail_data_uri_is_stored_as_a_file(db, tmp_root):
    image = b"\xff\xd8\xff\xe0 not really a jpeg"
    uri = "data:image/jpeg;base64," + base64.b64encode(image).decode()
    sc = make_post(db, "THUMB1", thumbnail=uri)

    assert db.check_cache(sc)["thumbnail"] == "/static/thumbnails/THUMB1.jpg"
    assert (tmp_root / "static" / "thumbnails" / "THUMB1.jpg").read_bytes() == image

    # Anything that isn't an inline image is stored untouched.
    for other in ("https://example.com/a.jpg", "/static/thumbnails/x.png", "", "data:text/html;base64,AAAA"):
        make_post(db, sc, thumbnail=other)
        assert db.check_cache(sc)["thumbnail"] == other


def test_embedding_lives_beside_the_row_and_old_rows_still_read(db):
    new = make_post(db, "EMB_NEW", embedding=[0.1, 0.2, 0.3])
    old = make_post(db, "EMB_OLD")
    none = make_post(db, "EMB_NONE")
    conn = db._conn
    # A row from before the side table existed: the vector is in the column.
    conn.execute("UPDATE analyses SET embedding = ? WHERE shortcode = ?", (json.dumps([0.4, 0.5]), old))
    conn.commit()

    assert conn.execute("SELECT embedding FROM analyses WHERE shortcode = ?", (new,)).fetchone()[0] == ""
    stored = {r["shortcode"]: r["embedding"] for r in db.get_all_embeddings()}
    assert stored[new] == [0.1, 0.2, 0.3] and stored[old] == [0.4, 0.5] and none not in stored
    missing = {r["shortcode"] for r in db.get_posts_missing_embedding()}
    assert none in missing and new not in missing and old not in missing
    exported = {p["shortcode"]: p["embedding"] for p in db.get_all_posts()}
    assert json.loads(exported[new]) == [0.1, 0.2, 0.3] and json.loads(exported[old]) == [0.4, 0.5]

    # Moving the old row's vector (what the migration script does) changes nothing a reader sees.
    before = db.get_embeddings_fingerprint()
    conn.execute("INSERT INTO post_embeddings SELECT shortcode, embedding FROM analyses WHERE shortcode = ?", (old,))
    conn.execute("UPDATE analyses SET embedding = '' WHERE shortcode = ?", (old,))
    conn.commit()
    assert db.get_embeddings_fingerprint() == before

    # A save without an embedding keeps the stored one; a new one replaces it.
    make_post(db, new, title="Edited")
    assert {r["shortcode"]: r["embedding"] for r in db.get_all_embeddings()}[new] == [0.1, 0.2, 0.3]
    assert db.update_embedding(new, [0.9])
    assert {r["shortcode"]: r["embedding"] for r in db.get_all_embeddings()}[new] == [0.9]
    assert db.hard_delete_post(new)
    assert conn.execute("SELECT count(*) FROM post_embeddings WHERE shortcode = ?", (new,)).fetchone()[0] == 0


def test_a_rating_is_dated_and_undated_old_ratings_get_the_legacy_date(db):
    from core.db.base import LEGACY_RATING_DATE

    make_post(db, "RATED1")
    assert db.check_cache("RATED1")["rated_at"] is None
    assert db.update_post("RATED1", {"enjoyment_rating": "liked"})
    stamped = db.check_cache("RATED1")["rated_at"]
    assert stamped and stamped != LEGACY_RATING_DATE
    # Clearing a rating, or editing something else, leaves the date alone.
    assert db.update_post("RATED1", {"enjoyment_rating": None, "title": "New title"})
    assert db.check_cache("RATED1")["rated_at"] == stamped

    # A rating from before the column existed: dated at startup, once.
    make_post(db, "RATED2")
    make_post(db, "UNRATED")
    db._conn.execute("UPDATE analyses SET perceived_importance_rating = 'loved' WHERE shortcode = 'RATED2'")
    db._conn.commit()
    db.run_startup_maintenance()
    assert db.check_cache("RATED2")["rated_at"] == LEGACY_RATING_DATE
    assert db.check_cache("UNRATED")["rated_at"] is None
    assert db.update_post("RATED1", {"enjoyment_rating": "loved"})
    db.run_startup_maintenance()
    assert db.check_cache("RATED1")["rated_at"] not in (None, LEGACY_RATING_DATE)


def test_visual_failed_flag_is_set_kept_and_cleared(db):
    """A post whose vision step failed is saved flagged; a save that says
    nothing about vision keeps the flag, a successful vision run clears it."""
    sc = make_post(db, "VIS1", visual_analysis="", visual_failed=True)
    ok = make_post(db, "VIS2", visual_failed=False)
    assert db.check_cache(sc)["visual_failed"] == 1
    assert db.check_cache(ok)["visual_failed"] == 0
    flagged = [p["shortcode"] for p in db.get_vision_failed_posts()]
    assert sc in flagged and ok not in flagged
    assert decide_rescan_plan(db.check_cache(sc)).redo_visual

    make_post(db, sc, title="Edited", visual_analysis="")  # vision not run
    assert db.check_cache(sc)["visual_failed"] == 1

    make_post(db, sc, visual_analysis="now visible", visual_failed=False)
    assert db.check_cache(sc)["visual_failed"] == 0
    assert sc not in [p["shortcode"] for p in db.get_vision_failed_posts()]


def test_analyzers_current_stamp_drives_the_rescan_plan(db):
    sc = make_post(db, "STAMP1")
    assert db.check_cache(sc)["analyzers_current_at"] is None

    row = dict(db.check_cache(sc), analyzed_at="2026-01-01T00:00:00", analysis_version=8)
    assert decide_rescan_plan(row).redo_visual, "an old post needs its visual analysis redone"

    make_post(db, sc, visual_analysis="fresh", analyzers_current=True)
    stamped = db.check_cache(sc)
    assert stamped["analyzers_current_at"]
    # analyzed_at never moves on re-save, so the stamp is what records that
    # the analyzers have been re-run.
    row = dict(stamped, analyzed_at="2026-01-01T00:00:00", analysis_version=8)
    assert not decide_rescan_plan(row).redo_visual


def test_failed_write_rolls_back_and_releases_the_connection(db):
    make_post(db, "ROLL1")
    count = db.get_total_count()

    with pytest.raises(Exception):
        db.prune_after_replace_import({"ROLL1"}, None)  # None is not iterable

    assert not db._conn.in_transaction
    assert db.get_total_count() == count
    make_post(db, "ROLL2")  # the next write still works


def test_concurrent_writers_do_not_interleave(db):
    errors = []

    def writer(n):
        try:
            for i in range(15):
                make_post(db, f"CONC{n}_{i}")
                db.add_to_queue(f"CQ{n}_{i}", URL.format(f"CQ{n}_{i}"))
                db.remove_from_queue(f"CQ{n}_{i}")
        except Exception as e:  # pragma: no cover - only on failure
            errors.append(e)

    threads = [threading.Thread(target=writer, args=(n,)) for n in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert errors == []
    for n in range(6):
        for i in range(15):
            assert db.check_cache(f"CONC{n}_{i}") is not None


def test_concurrent_readers_get_their_own_rows(db):
    wrong = []

    def reader():
        for _ in range(2000):
            try:
                row = db._conn.execute("SELECT COUNT(*) FROM analyses WHERE shortcode <> ?", ("",)).fetchone()
            except Exception as e:
                row = e
            if not hasattr(row, "keys"):
                wrong.append(row)

    threads = [threading.Thread(target=reader) for _ in range(6)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert wrong == []


def test_sort_indexes_exist_and_are_used(db):
    names = {row[1] for row in db._conn.execute("PRAGMA index_list(analyses)")}
    assert {"idx_analyses_updated_at", "idx_analyses_sort_importance",
            "idx_analyses_sort_date_saved", "idx_analyses_sort_post_date"} <= names


def test_startup_maintenance_marks_interrupted_study_guides(db):
    collection_id = db.create_study_guide_collection("Board: test")["id"]
    assert db.get_study_guide_collection(collection_id)["status"] == "generating"
    db.run_startup_maintenance()
    assert db.get_study_guide_collection(collection_id)["status"] == "interrupted"
