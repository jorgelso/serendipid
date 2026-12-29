"""A finished analysis must always give its queue slot back, even when the
database write that does so fails the first time."""

import sqlite3

import pytest

import api_common
import import_saved_instagram as importer

URL = "https://www.instagram.com/reel/{}/"


@pytest.fixture
def processing(db):
    created = []

    def make(shortcode):
        db.mark_processing(shortcode, URL.format(shortcode), "instagram")
        created.append(shortcode)
        return shortcode

    yield make
    api_common._pending_releases.clear()
    for shortcode in created:
        db.remove_from_queue(shortcode)


def test_release_is_retried_after_a_locked_database(db, processing):
    sc = processing("SLOT1")
    other = sqlite3.connect(str(db.db_path), isolation_level=None)
    db._conn.execute("PRAGMA busy_timeout=50")
    try:
        other.execute("BEGIN IMMEDIATE")  # another process mid-write
        assert api_common._release_slot(sc) is False
        api_common._retry_pending_releases()
        assert db.get_processing() == [sc]
        other.execute("ROLLBACK")
    finally:
        other.close()
        db._conn.execute("PRAGMA busy_timeout=15000")

    api_common._retry_pending_releases()
    assert db.get_processing() == []
    assert not api_common._pending_releases


def test_pending_release_leaves_a_new_request_alone(db, processing):
    sc = processing("SLOT2")
    api_common._pending_releases[sc] = None
    db.remove_from_queue(sc)
    db.add_to_queue(sc, URL.format(sc))

    api_common._retry_pending_releases()
    assert db.get_queue_status(sc) == "queued"
    assert not api_common._pending_releases


def test_unrecorded_handoff_becomes_a_retry(db, processing):
    sc = processing("SLOT3")
    api_common._release_slot(sc, retry=(URL.format(sc), "instagram"))
    assert db.get_queue_status(sc) == "retry"


def test_recorded_retry_is_not_touched(db, processing):
    sc = processing("SLOT4")
    db.queue_for_retry(sc, URL.format(sc), "instagram", "instagram_rate_limit", retry_hours=24)
    before = tuple(db._conn.execute("SELECT * FROM processing_queue WHERE shortcode = ?", (sc,)).fetchone())
    api_common._release_slot(sc, retry=(URL.format(sc), "instagram"))
    assert tuple(db._conn.execute("SELECT * FROM processing_queue WHERE shortcode = ?", (sc,)).fetchone()) == before


def test_importer_reports_a_queue_position():
    detail = "Server busy analyzing 1 post. Your request is queued (position: 74). It will be processed automatically."
    assert importer.queued_message(detail) == "Queued (position 74), will be analyzed automatically"
    assert importer.queued_message("busy") == "Queued, will be analyzed automatically"
