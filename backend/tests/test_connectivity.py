"""An internet outage must delay queued posts, never drop them."""

import socket

import instaloader
import pytest
import requests

import api_common
import main
from core import connectivity
from instagram import instagram_downloader as downloader

URL = "https://www.instagram.com/reel/{}/"


def _wrapped(cause):
    try:
        raise instaloader.exceptions.ConnectionException("JSON Query failed") from cause
    except instaloader.exceptions.ConnectionException as e:
        return e


def test_connection_errors_are_told_apart_from_refusals():
    assert connectivity.is_connection_error(_wrapped(requests.exceptions.ConnectionError("dns")))
    assert connectivity.is_connection_error(socket.gaierror(8, "nodename nor servname"))
    assert not connectivity.is_connection_error(_wrapped(None))
    assert not connectivity.is_connection_error(None)


@pytest.mark.parametrize("cause, raises", [(requests.exceptions.ConnectionError("dns"), True), (None, False)])
def test_downloader_reports_an_outage_separately(monkeypatch, cause, raises):
    def fail(*_a, **_k):
        raise _wrapped(cause)

    monkeypatch.setattr(downloader.instaloader.Post, "from_shortcode", fail)
    monkeypatch.setattr(downloader, "_load_credentials", lambda: ("", ""))
    if raises:
        with pytest.raises(downloader.DownloadConnectionError):
            downloader._download_via_instaloader(URL.format("NET0"))
    else:
        assert downloader._download_via_instaloader(URL.format("NET0")) is None


@pytest.mark.parametrize("online, error, reason", [
    (False, None, "network_unavailable"),
    (True, requests.exceptions.ConnectTimeout("t"), "site_unreachable"),
    (True, None, None),
])
def test_main_schedules_a_retry_only_for_network_failures(db, monkeypatch, online, error, reason):
    sc = "NET1"
    monkeypatch.setattr(main, "is_online", lambda: online)
    db.mark_processing(sc, URL.format(sc), "instagram")
    try:
        assert main._queue_if_unreachable(db, URL.format(sc), sc, "instagram", error) is (reason is not None)
        assert db.get_queue_status(sc) == ("retry" if reason else "processing")
        row = db._conn.execute("SELECT reason FROM processing_queue WHERE shortcode = ?", (sc,)).fetchone()
        assert (row["reason"] or None) == reason
    finally:
        db.remove_from_queue(sc)


class _Stop(BaseException):
    pass


def test_worker_pauses_while_offline_and_then_resumes(db, monkeypatch, tmp_path):
    from core import run_logs

    codes = ["NETA", "NETB"]
    for sc in codes:
        db.add_to_queue(sc, URL.format(sc))
    started, sleeps = [], []
    # Offline right after the first item fails, for two checks, then online.
    answers = iter([False, False, False, True])

    class FakeProcess:
        def __init__(self, cmd, **_k):
            started.append((cmd[2], len(sleeps)))
            self.returncode = 1 if len(started) == 1 else 0

        def wait(self, timeout=None):
            return self.returncode

    def fake_sleep(seconds):
        sleeps.append(seconds)
        if len(started) == 2 or len(sleeps) > 20:
            raise _Stop

    monkeypatch.setattr(run_logs, "LOGS_DIR", tmp_path)
    monkeypatch.setattr(api_common, "is_online", lambda: next(answers))
    monkeypatch.setattr(api_common.subprocess, "Popen", FakeProcess)
    monkeypatch.setattr(api_common.time, "sleep", fake_sleep)
    try:
        with pytest.raises(_Stop):
            api_common.queue_worker()
        assert [url for url, _ in started] == [URL.format(sc) for sc in codes]
        assert sleeps.count(api_common.OFFLINE_CHECK_SECONDS) == 2
        assert db.get_queue_status("NETA") == "retry"  # kept, not dropped
        assert db.get_queue_status("NETB") is None     # analyzed once back online
    finally:
        for sc in codes:
            db.remove_from_queue(sc)
