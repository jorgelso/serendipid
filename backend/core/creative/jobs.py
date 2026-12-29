"""
Runs the look step for queued posts: measure, send in batches at half price,
store the records. One background thread in the API process; the measuring
runs in processes of its own (measure.py).

Everything a restart needs is in creative_jobs, so start() after a restart
picks up batches that were already sent. Every request reserves the most it
can cost before it is sent, so the monthly limit cannot be passed.
"""

import threading
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

from core import app_config
from core.creative import claude, look, measure, search, techniques

GROUP_BYTES = 8_000_000  # one 50 MB upload timed out on a home connection
MEASURE_AT_ONCE = 2
TRIES = 3
POLL_S = 20
OFFLINE_S = 60

LIMIT = "limit"


def _log(message: str):
    from api_common import logger
    logger.info(f"Creativity: {message}")


def _api_key():
    from core.model_router import get_router
    return get_router()._key("ANTHROPIC_API_KEY")


class Runner:
    def __init__(self):
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._thread = None
        self._prepared = {}  # shortcode -> (request, bytes, most it can cost)
        # Why the last run ended early or is stuck: None, LIMIT or a message.
        self.problem = None

    @property
    def running(self) -> bool:
        return self._thread is not None

    def start(self, db) -> None:
        """Work through the queue in the background. Does nothing if it is empty; wakes a run that is waiting."""
        with self._lock:
            if self._thread is None and db.get_creative_jobs("waiting", "sending", "sent"):
                self.problem = None
                self._thread = threading.Thread(target=self._run, args=(db,), daemon=True)
                self._thread.start()
            self._wake.set()

    def _run(self, db):
        while True:
            try:
                self._work(db)
                return
            except claude.ConnectionLost as e:
                # A laptop that was asleep, or no network: keep trying.
                self.problem = str(e)
                self._pause(OFFLINE_S)
            except Exception as e:
                with self._lock:
                    self._finish(str(e) or type(e).__name__)
                return

    def _work(self, db):
        self._recover(db)
        while True:
            self._settle(db)
            blocked = self._send_next(db)
            self.problem = None  # the API answered
            if db.get_creative_jobs("sent"):
                if blocked or not db.get_creative_jobs("waiting"):
                    self._pause(POLL_S)
                continue
            with self._lock:  # so that a start() at this moment is not lost
                if blocked or not db.get_creative_jobs("waiting"):
                    self._finish(LIMIT if blocked else None)
                    return

    def _pause(self, seconds):
        self._wake.wait(seconds)
        self._wake.clear()

    def _finish(self, problem):
        self._thread, self.problem = None, problem
        self._prepared.clear()
        _log(f"analysis stopped: {problem}" if problem else "analysis finished")

    def _recover(self, db):
        """Jobs left in 'sending' by a crash: find their batch, or send them again."""
        groups = defaultdict(list)
        for job in db.get_creative_jobs("sending"):
            groups[job["sending_at"]].append(job["shortcode"])
        for sending_at, names in groups.items():
            batch = claude.find_batch(datetime.fromisoformat(sending_at), len(names), _api_key(), db.creative_batch_ids())
            if batch:
                db.mark_creative_sent(names, batch)
            else:
                db.return_creative_jobs(names)

    # ── Sending ────────────────────────────────────────────────────────────

    def _prepare(self, db, shortcode):
        """Measure one post and build its request. A post that cannot be measured fails at once."""
        post = db.get_look_input(shortcode)
        if not post:
            db.fail_creative_job(shortcode, "The post was hidden or removed from Creativity.")
            return
        try:
            measured, sheets = measure.measure_post(shortcode)
            request = look.build_request(look.build_packet(post, measured), sheets)
        except (measure.MeasureError, look.LookError) as e:
            db.fail_creative_job(shortcode, str(e))
            return
        db.save_creative_measures(shortcode, measure.EXTRACTOR_VERSION, measured)
        self._prepared[shortcode] = (request, sum(len(jpeg) for _, jpeg in sheets) * 4 // 3,
                                     claude.worst_case_usd(request, sheets, batch=True))

    def _send_next(self, db) -> bool:
        """Send one group of waiting posts. True if the monthly limit is in the way."""
        waiting = [job["shortcode"] for job in db.get_creative_jobs("waiting")]
        self._prepared = {sc: self._prepared[sc] for sc in waiting if sc in self._prepared}
        if not waiting:
            return False
        if self._room(db) <= 0:
            return True
        with ThreadPoolExecutor(MEASURE_AT_ONCE) as pool:
            todo = [sc for sc in waiting if sc not in self._prepared]
            while todo and sum(size for _, size, _ in self._prepared.values()) < GROUP_BYTES:
                now, todo = todo[:MEASURE_AT_ONCE], todo[MEASURE_AT_ONCE:]
                list(pool.map(lambda sc: self._prepare(db, sc), now))

        room, group, size = self._room(db), {}, 0
        for sc, (request, bytes_, usd) in self._prepared.items():
            if usd > room or (group and size + bytes_ > GROUP_BYTES):
                break
            group[sc], size, room = usd, size + bytes_, room - usd
        if not group:
            return bool(self._prepared)

        names = db.mark_creative_sending(group)
        if not names:
            return False
        try:
            batch = claude.create_batch({sc: self._prepared[sc][0] for sc in names}, _api_key(), db.creative_batch_ids())
        except claude.ConnectionLost:
            raise  # may have arrived: stays 'sending', and _recover() looks for it
        except claude.ClaudeError:
            db.return_creative_jobs(names)
            raise
        db.mark_creative_sent(names, batch)
        for sc in names:
            del self._prepared[sc]
        _log(f"{len(names)} post(s) sent")
        return False

    @staticmethod
    def _room(db) -> float:
        return app_config.creative_monthly_limit_usd() - db.creative_spent_usd() - db.creative_reserved_usd()

    # ── Results ────────────────────────────────────────────────────────────

    def _settle(self, db):
        """Store the results of every batch that has ended."""
        batches = defaultdict(list)
        for job in db.get_creative_jobs("sent"):
            batches[job["batch_id"]].append(job["shortcode"])
        stored = 0
        for batch, names in batches.items():
            results = claude.batch_results(batch, _api_key())
            if results is not None:
                stored += sum(self._store(db, sc, results.get(sc), batch) for sc in names)
        if stored:
            _log(f"{stored} record(s) stored")
            search.index_statements(db)
            techniques.name_new(db)

    @staticmethod
    def _store(db, shortcode, result, batch) -> bool:
        if not result or result["type"] != "succeeded":
            error = ((result or {}).get("error") or {}).get("error") or {}
            db.fail_creative_job(shortcode, error.get("message") or f"No answer ({(result or {}).get('type', 'missing')}).", TRIES)
            return False
        response = result["message"]
        usd = claude.cost_usd(look.MODEL, response["usage"], batch=True)
        db.log_creative_spend("look", look.MODEL, usd, response["usage"], shortcode, batch)
        try:
            post = db.get_look_input(shortcode)
            if not post:
                raise look.LookError("The post was hidden or removed from Creativity.")
            record, _ = look.check(look.parse(response), look.build_packet(post, db.get_creative_measures(shortcode)))
        except Exception as e:  # one odd answer must not stop the others
            db.fail_creative_job(shortcode, str(e) or type(e).__name__, TRIES)
            return False
        db.save_creative_record(record, look.MODEL, usd)
        return True


runner = Runner()
