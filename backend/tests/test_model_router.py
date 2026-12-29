"""Failure handling, shared ranking state and fallback of the model router."""

import json

import pytest
import requests


def _http_error(status):
    error = requests.HTTPError(f"{status} Client Error")
    error.response = type("Response", (), {"status_code": status})()
    return error


@pytest.mark.parametrize(
    "error, kind",
    [
        (Exception("429 rate limit: slow down"), "rate_limit"),
        (Exception("RESOURCE_EXHAUSTED quota"), "rate_limit"),
        (Exception("used 1429 tokens, bad request"), "error"),
        (requests.exceptions.ConnectionError("dns"), "network"),
        (requests.exceptions.ReadTimeout("slow"), "network"),
        (TimeoutError(), "network"),
        (_http_error(401), "auth"),
        (ImportError("no module named groq"), "error"),
    ],
)
def test_failures_are_classified(router_module, error, kind):
    assert router_module._classify_failure(error) == kind


def test_two_processes_keep_each_others_cooldowns(router_module):
    """api.py and every main.py subprocess share one ranking file. One
    writing its state must not erase what another just recorded."""
    first, second = router_module.ModelRouter(), router_module.ModelRouter()
    key_a, key_b = list(router_module.MODELS_BY_KEY)[:2]

    first._record_failure(key_a, Exception("429 rate limit"))
    second._record_failure(key_b, Exception("boom"))

    on_disk = json.loads(router_module.RANKINGS_FILE.read_text())
    assert on_disk[key_a]["down_until"] and on_disk[key_b]["down_until"]

    third = router_module.ModelRouter()
    assert third._state[key_a]["down_until"] and third._state[key_b]["down_until"]


def test_network_failure_does_not_put_a_model_on_cooldown(router_module):
    router = router_module.ModelRouter()
    key = next(iter(router_module.MODELS_BY_KEY))
    router._record_failure(key, requests.exceptions.ConnectionError("offline"))
    assert not json.loads(router_module.RANKINGS_FILE.read_text())[key].get("down_until")


def test_priority_comes_from_the_registry_not_the_saved_file(router_module):
    router = router_module.ModelRouter()
    key = next(iter(router_module.MODELS_BY_KEY))
    router._state[key]["base_priority"] = 999  # a stale value from an old file
    router._state[key]["avg_response_s"] = None
    assert router._effective_priority(key) < 900


def test_empty_answer_falls_through_to_the_next_model(router_module):
    router = router_module.ModelRouter()
    router._ranked_models = lambda task: list(router_module.MODELS_BY_KEY)[:4]
    answers = iter(["", "   ", "a real answer"])
    assert router._run_ranked("text", lambda model: next(answers), icon="x", none_available="none") == "a real answer"


def test_being_offline_stops_early_instead_of_trying_every_model(router_module):
    router = router_module.ModelRouter()
    router._ranked_models = lambda task: list(router_module.MODELS_BY_KEY)
    tried = []

    def offline(model):
        tried.append(model)
        raise requests.exceptions.ConnectionError("offline")

    with pytest.raises(RuntimeError, match="network"):
        router._run_ranked("text", offline, icon="x", none_available="none")
    assert len(tried) < len(router_module.MODELS_BY_KEY)
    assert not any(
        entry.get("down_until") for entry in json.loads(router_module.RANKINGS_FILE.read_text()).values()
    ), "an outage must not leave every model on cooldown"


def test_study_guide_call_raises_on_an_empty_answer(router_module, monkeypatch):
    router = router_module.ModelRouter()
    monkeypatch.setattr(router, "_key", lambda name: "sk-test")
    monkeypatch.setattr(router, "_openai_text", lambda *args, **kwargs: "")
    with pytest.raises(RuntimeError):
        router.generate_openai_only_text("prompt", "some-model")


def test_openai_requests_fit_current_models():
    """Newer OpenAI models reject max_tokens and temperature, in batch requests too."""
    from core.model_router import get_router
    from core.router.registry import ELOQUENCE_MODEL, OPENAI_TEXT_MODEL
    from core.eloquence import build_eloquence_batch_request

    router = get_router()
    bodies = [
        router.build_batch_chat_request("a", "hi")["body"],
        router.build_batch_vision_request("b", "hi", ["aGk="])["body"],
        build_eloquence_batch_request("c", "hi")["body"],
    ]
    assert [b["model"] for b in bodies] == [OPENAI_TEXT_MODEL, OPENAI_TEXT_MODEL, ELOQUENCE_MODEL]
    for body in bodies:
        assert "max_tokens" not in body and "temperature" not in body
        assert body["max_completion_tokens"] > 0
    for retired in ("gpt-4.1", "gpt-4o"):
        assert not any(b["model"].startswith(retired) for b in bodies)
