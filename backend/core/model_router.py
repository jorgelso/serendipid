#!/usr/bin/env python3
"""
AI Model Router for Serendipid
================================
Multi-provider routing with automatic fallback, response-time ranking,
and dynamic re-ranking as models change speed or go down.

Inspired by / referencing:
  • FreeRide (Shaivpidadi/FreeRide) — dynamic OpenRouter free-model discovery,
    quality scoring (context/capabilities/recency/provider trust), 30-min
    rate-limit cooldown, 6-hour cache
  • Nexlify (dev-sufyaan/Nexlify) — route:"fallback" uptime optimizer, newer
    model IDs (QwQ-32B, DeepSeek-Chat, Dolphin-Mistral, DeepSeek-R1-Qwen-32B),
    Google + Groq + OpenRouter unified approach
  • openrouter-free-model (jomonylw) — free model detection logic

Priority order (defaults, adjusted dynamically by measured latency):
  TEXT:   OpenAI (if configured) → Anthropic (if configured) → Groq → Gemini → OpenRouter (hardcoded best) → Dynamic free OpenRouter → Local Ollama
  VISION: OpenAI (if configured) → Anthropic (if configured) → Gemini → Groq Vision → OpenRouter Vision → Local Ollama Vision

API keys — store in backend/.api_keys (gitignored), one per line:
    GROQ_API_KEY=gsk_...
    GEMINI_API_KEY=AIza...
    OPENROUTER_API_KEY=sk-or-...
    OPENAI_API_KEY=sk-...
    ANTHROPIC_API_KEY=sk-ant-...

Performance state persisted to backend/model_rankings.json (rankings survive restarts).
Dynamic model list cached in backend/openrouter_free_models.json (refreshed every 6 h).

Preferred provider: start the backend with --prefer <provider> (start.py or
api.py; or set SERENDIPID_PREFERRED_PROVIDER) to try that provider's models
before everything else for that run — the rest of the fallback order is unchanged.

CLI:
  python model_router.py                  → show rankings
  python model_router.py reset <key>      → clear cooldown for a model key
  python model_router.py refresh          → force-refresh OpenRouter free model list
"""

import os
import json
import time
import threading
from typing import Optional, List, Dict, Any
from datetime import datetime, timedelta
# Everything in registry/failures is re-exported: other modules import the
# model ids, constants and helpers from core.model_router.
from core.router.registry import (  # noqa: F401
    ANTHROPIC_API_VERSION,
    ANTHROPIC_TEXT_MODEL,
    API_KEYS_FILE,
    CONFIG_DIR,
    EMA_ALPHA,
    IMPORTANCE_MODEL,
    MODELS,
    MODELS_BY_KEY,
    MODEL_DOWN_COOLDOWN_S,
    MODEL_RATE_LIMIT_COOLDOWN_S,
    OPENAI_TEXT_MODEL,
    OPENROUTER_API_MODELS_URL,
    OPENROUTER_FREE_CACHE_FILE,
    OPENROUTER_FREE_CACHE_HOURS,
    PREFERRED_PROVIDER_BOOST,
    PREFERRED_PROVIDER_ENV,
    PROVIDERS,
    RANKINGS_FILE,
    RANKING_WEIGHTS,
    TRUSTED_PROVIDERS,
    _has_image_input,
    preferred_provider,
    preferred_provider_from_argv,
)
from core.router.failures import (  # noqa: F401
    EmptyModelResponse,
    _NETWORK_ERROR_NAMES,
    _NETWORK_FAILURES_BEFORE_ABORT,
    _SKIP,
    _classify_failure,
    _failure_status,
    _state_file_lock,
)
from core.router.free_models import FreeModelsMixin
from core.router.providers import ProvidersMixin
from core.router.openai_batch import OpenAIBatchMixin


class ModelRouter(FreeModelsMixin, ProvidersMixin, OpenAIBatchMixin):
    """
    Routes AI requests to the best available model.
    - Tries models in order of effective priority (base + response-time penalty)
    - Marks failed models as 'down' for MODEL_DOWN_COOLDOWN_S seconds
    - Updates EMA response-time estimates after each successful call
    - Saves state to model_rankings.json so rankings persist across restarts
    """

    def __init__(self):
        self._lock = threading.Lock()
        self._api_keys: Dict[str, str] = {}
        self._state: Dict[str, Dict] = {}
        # Model key of the most recent successful generate_*/analyze_images
        # call on this instance — callers that need to know which model
        # actually produced a given result (e.g. main.py stamping
        # analyses.model_used) read this right after the call returns.
        self.last_model_used: Optional[str] = None
        # Id of the model behind the last generate_importance_text() answer,
        # stored with the score as analyses.importance_model.
        self.last_importance_model: Optional[str] = None
        # Dynamically discovered free OpenRouter models (FreeRide approach)
        self._dynamic_models: Dict[str, Dict] = {}
        self._dynamic_models_lock = threading.Lock()
        self._load_api_keys()
        self._load_state()
        self._print_startup_status()
        # Background: discover & rank free OpenRouter models, auto-refreshes every OPENROUTER_FREE_CACHE_HOURS
        threading.Thread(target=self._auto_refresh_loop, daemon=True).start()

    # ── Configuration ─────────────────────────────────────────────────────────

    def _load_api_keys(self):
        """Load API keys from environment and .api_keys file."""
        for k in ("GROQ_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY", "OPENAI_CHAT_API_KEY",
                  "ANTHROPIC_API_KEY"):
            v = os.environ.get(k)
            if v:
                self._api_keys[k] = v

        if API_KEYS_FILE.exists():
            with open(API_KEYS_FILE, "r") as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        k, v = line.split("=", 1)
                        self._api_keys[k.strip()] = v.strip()

    def _key(self, name: str) -> Optional[str]:
        return self._api_keys.get(name) or None

    def reload_api_keys(self):
        """Reload API keys from environment and .api_keys file."""
        self._api_keys.clear()
        self._load_api_keys()
        print("🔑 API keys reloaded")

    def get_available_providers(self) -> Dict[str, bool]:
        """Return dict of provider -> has_key."""
        return {
            "groq": bool(self._key("GROQ_API_KEY")),
            "gemini": bool(self._key("GEMINI_API_KEY")),
            "openrouter": bool(self._key("OPENROUTER_API_KEY")),
            "openai": bool(self._key("OPENAI_API_KEY")),
            "anthropic": bool(self._key("ANTHROPIC_API_KEY")),
            "ollama": True,  # Always available
        }

    def set_api_key(self, provider: str, api_key: str) -> bool:
        """Set an API key for a provider and persist to file."""
        key_name = f"{provider.upper()}_API_KEY"
        valid_providers = ["GROQ_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"]
        
        if key_name not in valid_providers:
            return False
        
        # Update in-memory
        self._api_keys[key_name] = api_key
        
        # Persist to file
        self._persist_api_key(key_name, api_key)
        return True

    def delete_api_key(self, provider: str) -> bool:
        """Delete an API key for a provider."""
        key_name = f"{provider.upper()}_API_KEY"
        valid_providers = ["GROQ_API_KEY", "GEMINI_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"]
        
        if key_name not in valid_providers:
            return False
        
        # Remove from memory
        self._api_keys.pop(key_name, None)
        
        # Remove from file
        self._remove_api_key(key_name)
        return True

    def _persist_api_key(self, key_name: str, api_key: str):
        """Persist an API key to the .api_keys file."""
        lines = []
        updated = False
        
        if API_KEYS_FILE.exists():
            with open(API_KEYS_FILE, "r") as f:
                for line in f:
                    if line.strip().startswith(f"{key_name}="):
                        lines.append(f"{key_name}={api_key}\n")
                        updated = True
                    else:
                        lines.append(line)
        
        if not updated:
            lines.append(f"{key_name}={api_key}\n")
        
        with open(API_KEYS_FILE, "w") as f:
            f.writelines(lines)

    def _remove_api_key(self, key_name: str):
        """Remove an API key from the .api_keys file."""
        if not API_KEYS_FILE.exists():
            return
        
        lines = []
        with open(API_KEYS_FILE, "r") as f:
            for line in f:
                if not line.strip().startswith(f"{key_name}="):
                    lines.append(line)
        
        with open(API_KEYS_FILE, "w") as f:
            f.writelines(lines)

    # ── Dynamic OpenRouter free-model discovery (FreeRide approach) ────────────

    def _default_model_state_dynamic(self, key: str, base_priority: float = 50) -> Dict:
        """Create a default state dict for any model key (static or dynamic)."""
        m = MODELS_BY_KEY.get(key) or self._dynamic_models.get(key) or {}
        bp = m.get("base_priority", base_priority)
        return {
            "key": key,
            "avg_response_s": None,
            "success_count": 0,
            "fail_count": 0,
            "down_until": None,
            "last_used": None,
            "last_error": None,
            "base_priority": bp,
        }

    # ── State persistence ──────────────────────────────────────────────────────

    def _default_model_state(self, model_key: str) -> Dict:
        """Backward-compat wrapper — delegates to _default_model_state_dynamic."""
        return self._default_model_state_dynamic(model_key)

    def _read_state_file(self) -> Dict:
        try:
            with open(RANKINGS_FILE, "r") as f:
                saved = json.load(f)
            return saved if isinstance(saved, dict) else {}
        except Exception:
            return {}

    def _load_state(self):
        # Restores every saved key, including the dynamically discovered
        # OpenRouter models (dyn_*): those aren't in MODELS_BY_KEY yet when
        # this runs, and dropping them meant each new process (every
        # main.py) forgot their cooldowns and retried a rate-limited model.
        saved = self._read_state_file()
        for key, value in saved.items():
            if isinstance(value, dict):
                self._state[key] = value
        for key in MODELS_BY_KEY:
            if key not in self._state:
                self._state[key] = self._default_model_state(key)

    def _update_state(self, mutate=None):
        """Change router state and persist it. Callers hold self._lock.

        The file is shared by several processes at once — the API, each
        main.py, and the analyzer subprocesses main.py runs three at a time
        — each with its own in-memory copy. Dumping that copy let the last
        writer erase cooldowns the others had just recorded, and a plain
        open(..., "w") let a process starting mid-write read a truncated
        file and reset every model to defaults.

        So the whole read-modify-write happens under a cross-process file
        lock: adopt what is on disk (other processes' updates), apply
        `mutate()` on top of that, and replace the file atomically.
        """
        try:
            CONFIG_DIR.mkdir(parents=True, exist_ok=True)
            with _state_file_lock():
                for key, value in self._read_state_file().items():
                    if isinstance(value, dict):
                        self._state[key] = value
                if mutate is not None:
                    mutate()
                tmp = RANKINGS_FILE.with_suffix(f".json.{os.getpid()}.tmp")
                with open(tmp, "w") as f:
                    json.dump(self._state, f, indent=2, default=str)
                os.replace(tmp, RANKINGS_FILE)
        except Exception:
            # Persistence is best-effort, but the in-memory change must
            # still happen if the file couldn't be read or written.
            if mutate is not None:
                try:
                    mutate()
                except Exception:
                    pass

    # ── Availability & ranking ─────────────────────────────────────────────────

    def _is_available(self, model_key: str) -> bool:
        """True if the model has an API key (or is local) and is not in cooldown."""
        # Look up in static registry first, then dynamic
        m = MODELS_BY_KEY.get(model_key) or self._dynamic_models.get(model_key)
        if m is None:
            return False
        prov = m["provider"]

        if prov == "groq" and not self._key("GROQ_API_KEY"):
            return False
        if prov == "gemini" and not self._key("GEMINI_API_KEY"):
            return False
        if prov == "openrouter" and not self._key("OPENROUTER_API_KEY"):
            return False
        # "key_name" lets a model entry use a dedicated key instead of the
        # default OPENAI_API_KEY (e.g. the chat task's own OPENAI_CHAT_API_KEY,
        # kept independent from the key used for analysis/embeddings).
        if prov == "openai" and not self._key(m.get("key_name", "OPENAI_API_KEY")):
            return False
        if prov == "anthropic" and not self._key("ANTHROPIC_API_KEY"):
            return False

        s = self._state.get(model_key, self._default_model_state_dynamic(model_key))
        if s.get("down_until"):
            try:
                if datetime.utcnow() < datetime.fromisoformat(s["down_until"]):
                    return False
            except Exception:
                pass
        return True

    def _effective_priority(self, model_key: str) -> float:
        """
        Compute sort key (lower = better).
        = base_priority + response_time_penalty (0–10)
        Unmeasured models keep their exact base_priority.
        """
        m = MODELS_BY_KEY.get(model_key) or self._dynamic_models.get(model_key) or {}
        s = self._state.get(model_key) or {}
        # The registry is the source of truth for base_priority. The copy
        # in the persisted state is only a fallback for a key the registry
        # no longer knows: preferring it made an edit to MODELS a no-op on
        # any install that already had a model_rankings.json.
        base = m.get("base_priority", s.get("base_priority", 50))
        avg_t = s.get("avg_response_s")
        # Each extra 3 s above a 2 s baseline adds 1 point of penalty (max 10)
        penalty = 0.0 if avg_t is None else min(10.0, max(0.0, (avg_t - 2.0) / 3.0))
        boost = PREFERRED_PROVIDER_BOOST if m.get("provider") == preferred_provider() else 0.0
        return float(base) + penalty - boost

    def _ranked_models(self, task_type: str) -> List[str]:
        """Return available model keys for task_type, best first (static + dynamic)."""
        static_candidates = [
            k for k, m in MODELS_BY_KEY.items()
            if m["type"] == task_type and self._is_available(k)
        ]
        # Add dynamic OpenRouter models (text only; no vision discovery yet)
        dynamic_candidates = []
        if task_type == "text":
            with self._dynamic_models_lock:
                dynamic_candidates = [
                    k for k, m in self._dynamic_models.items()
                    if m["type"] == task_type and self._is_available(k)
                    and k not in MODELS_BY_KEY  # don't double-count
                ]
        all_candidates = static_candidates + dynamic_candidates
        return sorted(all_candidates, key=self._effective_priority)

    # ── State recording ────────────────────────────────────────────────────────

    def _state_entry(self, model_key: str) -> Dict:
        # Ensure state exists (dynamic models may not be pre-seeded)
        if model_key not in self._state:
            self._state[model_key] = self._default_model_state_dynamic(model_key)
        return self._state[model_key]

    def _record_success(self, model_key: str, elapsed: float):
        self.last_model_used = model_key

        def mutate():
            s = self._state_entry(model_key)
            prev = s.get("avg_response_s")
            s["avg_response_s"] = (
                elapsed if prev is None
                else EMA_ALPHA * elapsed + (1 - EMA_ALPHA) * prev
            )
            s["success_count"] = s.get("success_count", 0) + 1
            s["down_until"] = None
            s["last_used"] = datetime.utcnow().isoformat()
            s["last_error"] = None

        with self._lock:
            self._update_state(mutate)

    def _record_failure(self, model_key: str, error: Any, status_code: int = 0) -> str:
        """
        Record a failed call and put the model in the cooldown its failure
        kind calls for. Returns the kind (see _classify_failure):

          rate_limit → 30 min (FreeRide approach)
          auth       → 30 min for every model sharing that provider's key —
                       a rejected key fails them all, no point finding that
                       out one model at a time
          network    → no cooldown at all. A dropped connection or timeout
                       says nothing about the model, and cooling each one
                       down turned a one-minute network blip into "No text
                       models available" for the next five.
          error      → 5 min
        """
        kind = _classify_failure(error, status_code)
        cooldown = {
            "rate_limit": MODEL_RATE_LIMIT_COOLDOWN_S,
            "auth": MODEL_RATE_LIMIT_COOLDOWN_S,
            "network": 0,
        }.get(kind, MODEL_DOWN_COOLDOWN_S)
        m = MODELS_BY_KEY.get(model_key) or self._dynamic_models.get(model_key) or {}

        def mutate():
            s = self._state_entry(model_key)
            s["fail_count"] = s.get("fail_count", 0) + 1
            s["last_error"] = str(error)[:200]
            if not cooldown:
                return
            down_until = (datetime.utcnow() + timedelta(seconds=cooldown)).isoformat()
            s["down_until"] = down_until
            if kind == "auth" and m:
                for other_key, other in MODELS_BY_KEY.items():
                    if (other["provider"] == m["provider"]
                            and other.get("key_name") == m.get("key_name")):
                        self._state_entry(other_key)["down_until"] = down_until

        with self._lock:
            self._update_state(mutate)
        if cooldown:
            print(f"  ⚠️  [{model_key}] {kind} — DOWN for {cooldown}s — {str(error)[:80]}")
        else:
            print(f"  ⚠️  [{model_key}] {kind} (no cooldown) — {str(error)[:80]}")
        return kind

    # ── Public API ─────────────────────────────────────────────────────────────

    def _run_ranked(self, task_type: str, call, *, icon: str, none_available: str) -> str:
        """
        The one fallback loop behind generate_text(), generate_chat_text()
        and analyze_images(): walk task_type's ranked models, return the
        first usable answer, record every outcome.

        call(model_entry) performs the provider call and returns its text,
        or _SKIP for a provider this task doesn't use.

        An empty answer counts as a failure, not a success. Providers do
        return 200 with no content (a GPT-5-family model that spent its
        whole token budget on reasoning, a response with no text blocks);
        accepting that stored an empty analysis and never tried the next
        model.

        Raises RuntimeError("All <task> models failed.") when nothing
        answered — also, without walking the rest of the list, once
        _NETWORK_FAILURES_BEFORE_ABORT different providers in a row failed
        on the network itself, since the machine is evidently offline.
        """
        ranked = self._ranked_models(task_type)
        if not ranked:
            raise RuntimeError(none_available)

        network_failed_providers = set()
        for key in ranked:
            m = MODELS_BY_KEY.get(key) or self._dynamic_models.get(key)
            if not m:
                continue
            print(f"  {icon} [{m['provider'].upper()}] {m['model_id']} ...", flush=True)
            t0 = time.time()
            try:
                result = call(m)
                if result is _SKIP:
                    continue
                if not result or not str(result).strip():
                    raise EmptyModelResponse("model returned an empty response")
                elapsed = time.time() - t0
                self._record_success(key, elapsed)
                print(f"  ✓ {elapsed:.1f}s", flush=True)
                return result
            except Exception as e:
                kind = self._record_failure(key, e)
                print(f"  ✗ Failed ({type(e).__name__}), trying next …", flush=True)
                if kind == "network":
                    network_failed_providers.add(m["provider"])
                    if len(network_failed_providers) >= _NETWORK_FAILURES_BEFORE_ABORT:
                        raise RuntimeError(
                            f"All {task_type} models failed. (network unreachable: "
                            f"{len(network_failed_providers)} providers in a row could not be reached)"
                        )
                else:
                    network_failed_providers.clear()

        raise RuntimeError(f"All {task_type} models failed.")

    def generate_text(self, prompt: str) -> str:
        """
        Generate text using the best available model.
        Falls back through the ranked list until one succeeds.
        Raises RuntimeError if all fail.
        """
        def call(m):
            prov = m["provider"]
            if prov == "groq":
                return self._groq_text(m["model_id"], prompt)
            if prov == "gemini":
                return self._gemini_text(m["model_id"], prompt)
            if prov == "openrouter":
                return self._openrouter_text(m["model_id"], prompt)
            if prov == "openai":
                return self._openai_text(m["model_id"], prompt)
            if prov == "anthropic":
                return self._anthropic_text(m["model_id"], prompt)
            if prov == "ollama":
                return self._ollama_text(m["model_id"], prompt)
            return _SKIP

        return self._run_ranked(
            "text", call, icon="🤖",
            none_available="No text models available. Add API keys to backend/config/.api_keys",
        )

    def generate_importance_text(self, prompt: str) -> str:
        """
        Score a post's importance using IMPORTANCE_MODEL (GPT-5.6 Luna)
        specifically, bypassing the latency-ranked fallback order that
        generate_text() uses. Importance needs *consistent* judgment across
        posts more than it needs speed — letting the provider drift to
        whichever model answers fastest at that moment (as happens for every
        other field in the combined summary prompt) produced visibly
        inconsistent scores between posts of comparable depth. Pinned
        independently of OPENAI_TEXT_MODEL (see IMPORTANCE_MODEL above),
        same reasoning as core/study_guide.py's STUDY_GUIDE_MODEL pin.
        Falls back to the standard ranked text order only if OpenAI is
        unavailable or fails, so scoring doesn't hard-break for setups
        without an OpenAI key.

        With --prefer anthropic, pins to ANTHROPIC_TEXT_MODEL instead (still
        one fixed model, so scores stay consistent within the run), falling
        back to the IMPORTANCE_MODEL path above if Claude is unavailable or
        fails. Scores from the two models aren't strictly comparable, so a
        run mixing both is worth avoiding for a big re-score.

        Deliberately does not call _record_success/_record_failure — mixing
        IMPORTANCE_MODEL's stats into "openai_gpt41"'s ranking entry (which
        tracks whatever OPENAI_TEXT_MODEL actually resolves to, a different
        model) would misattribute them. Same trap documented on
        generate_openai_only_text() below.

        Sets last_importance_model to the id of the model that answered.
        """
        self.last_importance_model = None
        if preferred_provider() == "anthropic" and self._is_available("anthropic_claude"):
            try:
                result = self._anthropic_text(ANTHROPIC_TEXT_MODEL, prompt)
                if result:
                    self.last_importance_model = ANTHROPIC_TEXT_MODEL
                    return result
                raise EmptyModelResponse("model returned an empty response")
            except Exception as e:
                print(f"  ✗ [{ANTHROPIC_TEXT_MODEL}] importance scoring failed ({e}), falling back to {IMPORTANCE_MODEL} …", flush=True)
        if self._is_available("openai_gpt41"):
            try:
                result = self._openai_text(IMPORTANCE_MODEL, prompt)
                if result:
                    self.last_importance_model = IMPORTANCE_MODEL
                    return result
                raise EmptyModelResponse("model returned an empty response")
            except Exception as e:
                print(f"  ✗ [{IMPORTANCE_MODEL}] importance scoring failed ({e}), falling back to ranked order …", flush=True)
        result = self.generate_text(prompt)
        key = self.last_model_used
        model = MODELS_BY_KEY.get(key) or self._dynamic_models.get(key) or {}
        self.last_importance_model = model.get("model_id") or key
        return result

    def generate_openai_only_text(self, prompt: str, model: str, max_tokens: int = 4000, timeout: int = 60) -> str:
        """
        Call OpenAI's chat-completions API directly with a specific model,
        bypassing everything else in this router — no ranked-fallback list,
        no Groq/Gemini/OpenRouter/Ollama, and not even OPENAI_TEXT_MODEL's
        configured default. Built for core/study_guide.py's multi-call
        pipeline: the user explicitly wants that pipeline pinned to OpenAI
        (specifically GPT-5.6 Luna) with zero fallback, so a partial
        pipeline (some chunks on one model, others on a fallback) never
        silently mixes quality across chunks/full/merge/final. Deliberately
        does not call _record_success/_record_failure — mixing this
        model's stats into "openai_gpt41"'s ranking entry (which tracks
        whatever OPENAI_TEXT_MODEL actually resolves to) would misattribute
        them to a different model.

        max_tokens/timeout are exposed (not hardcoded) because GPT-5-family
        models spend part of max_completion_tokens on invisible reasoning
        before writing anything — a real incident here was a merge call
        whose reasoning alone consumed the entire default 4000-token budget
        (finish_reason "length", reasoning_tokens 4000, empty content), so
        core/study_guide.py's merge/reconcile calls need real headroom, and
        a much larger token budget needs a correspondingly longer timeout
        than this router's normal quick calls.

        Raises RuntimeError immediately (no retry, no fallback) if
        OPENAI_API_KEY isn't configured or the call fails.
        """
        if not self._key("OPENAI_API_KEY"):
            raise RuntimeError(
                "OPENAI_API_KEY not configured — this feature is pinned to OpenAI specifically, no fallback."
            )
        try:
            result = self._openai_text(model, prompt, max_tokens=max_tokens, timeout=timeout)
        except Exception as e:
            raise RuntimeError(f"OpenAI ({model}) call failed: {e}") from e
        if not result:
            # 200 with no content — typically finish_reason "length" with
            # the whole budget spent on reasoning (see above). Persisting
            # that would store an empty study guide.
            raise RuntimeError(
                f"OpenAI ({model}) returned an empty response (token budget of {max_tokens} likely "
                f"exhausted before any output)."
            )
        return result

    def generate_chat_text(self, prompt: str) -> str:
        """
        Generate a RAG chatbot answer using the "chat" task's own provider
        order (Gemini → OpenAI[dedicated OPENAI_CHAT_API_KEY] → Anthropic → local Ollama)
        — deliberately separate from generate_text()'s "text" task, so the
        chatbot's provider/key choice never depends on what's configured for
        analysis/summary generation.
        Raises RuntimeError if all fail.
        """
        def call(m):
            prov = m["provider"]
            if prov == "gemini":
                return self._gemini_text(m["model_id"], prompt)
            if prov == "openai":
                return self._openai_text(
                    m["model_id"], prompt, api_key=self._key(m.get("key_name", "OPENAI_API_KEY"))
                )
            if prov == "anthropic":
                return self._anthropic_text(m["model_id"], prompt)
            if prov == "ollama":
                return self._ollama_text(m["model_id"], prompt)
            return _SKIP

        return self._run_ranked(
            "chat", call, icon="💬",
            none_available="No chat models available. Add GEMINI_API_KEY, OPENAI_CHAT_API_KEY, "
                           "ANTHROPIC_API_KEY, or run local Ollama.",
        )

    def analyze_images(self, prompt: str, images_b64: List[str]) -> str:
        """
        Analyze one or more images using the best available vision model.
        images_b64: list of base64-encoded JPEG strings.
        Falls back through the ranked list until one succeeds.
        Raises RuntimeError if all fail.
        """
        def call(m):
            prov = m["provider"]
            if prov == "groq":
                return self._groq_vision(m["model_id"], prompt, images_b64)
            if prov == "gemini":
                return self._gemini_vision(m["model_id"], prompt, images_b64)
            if prov == "openrouter":
                return self._openrouter_vision(m["model_id"], prompt, images_b64)
            if prov == "openai":
                return self._openai_vision(m["model_id"], prompt, images_b64)
            if prov == "anthropic":
                return self._anthropic_vision(m["model_id"], prompt, images_b64)
            if prov == "ollama":
                return self._ollama_vision(m["model_id"], prompt, images_b64)
            return _SKIP

        return self._run_ranked(
            "vision", call, icon="🔭",
            none_available="No vision models available. Add API keys to backend/config/.api_keys",
        )

    def generate_embedding(self, text: str) -> Optional[List[float]]:
        """
        Generate a text embedding via OpenAI's text-embedding-3-small.
        Used for semantic search / similarity over analyzed posts.
        Returns None (not an exception) if no OpenAI key is configured or
        the call fails — embeddings are a nice-to-have, not required for a
        post to be considered successfully analyzed.
        """
        api_key = self._key("OPENAI_API_KEY")
        if not api_key or not text.strip():
            return None
        import requests
        try:
            resp = requests.post(
                "https://api.openai.com/v1/embeddings",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={"model": "text-embedding-3-small", "input": text[:8000]},
                timeout=30,
            )
            resp.raise_for_status()
            return resp.json()["data"][0]["embedding"]
        except Exception as e:
            print(f"  ⚠️  Embedding generation failed: {e}", flush=True)
            return None

    # ── Utilities ──────────────────────────────────────────────────────────────

    def print_rankings(self):
        """Print a full ranked table of all models with performance stats (static + dynamic)."""
        print("\n" + "=" * 80)
        print("🏆  AI MODEL RANKINGS  (auto-sorted by speed + reliability)")
        print("=" * 80)
        for task_type in ("text", "vision"):
            print(f"\n{'─' * 80}")
            print(f"  {task_type.upper()} MODELS  (rank 1 = currently preferred)")
            print(f"{'─' * 80}")
            static_keys = [k for k, m in MODELS_BY_KEY.items() if m["type"] == task_type]
            dyn_keys    = [k for k, m in self._dynamic_models.items() if m["type"] == task_type]
            all_keys    = static_keys + [k for k in dyn_keys if k not in MODELS_BY_KEY]
            sorted_keys = sorted(all_keys, key=self._effective_priority)
            for i, key in enumerate(sorted_keys, 1):
                m = MODELS_BY_KEY.get(key) or self._dynamic_models.get(key)
                if not m:
                    continue
                s     = self._state.get(key, self._default_model_state_dynamic(key))
                avail = "✓ UP  " if self._is_available(key) else "✗ DOWN"
                avg_t = s["avg_response_s"]
                avg_str = f"{avg_t:5.1f}s" if avg_t is not None else "  new "
                n_ok  = s.get("success_count", 0)
                n_err = s.get("fail_count", 0)
                tag   = "[dyn]" if key.startswith("dyn_") else "     "
                print(
                    f"  {i:2}. [{avail}] {tag} "
                    f"{m['provider']:<12} "
                    f"{m['model_id']:<48} "
                    f"avg={avg_str}  ok={n_ok}  fail={n_err}"
                )
        dyn_count = len(self._dynamic_models)
        print(f"\n  ({dyn_count} additional free models discovered dynamically from OpenRouter)")
        print()

    def reset_model(self, model_key: str):
        """Manually clear the down-cooldown for a specific model key."""
        if model_key in self._state:
            def mutate():
                self._state[model_key]["down_until"] = None
                self._state[model_key]["fail_count"] = 0

            with self._lock:
                self._update_state(mutate)
            print(f"✓ Reset model: {model_key}")
        else:
            print(f"Unknown model key: {model_key}")

    def refresh_models(self):
        """Force-refresh the OpenRouter free model list (ignores cache)."""
        # Remove stale cache so _refresh_openrouter_models fetches fresh data
        try:
            OPENROUTER_FREE_CACHE_FILE.unlink(missing_ok=True)
        except Exception:
            pass
        self._refresh_openrouter_models()
        print(f"✓ Refreshed: {len(self._dynamic_models)} dynamic models loaded")

    def _print_startup_status(self):
        parts = []
        parts.append("Groq ✓"        if self._key("GROQ_API_KEY")        else "Groq ✗")
        parts.append("Gemini ✓"      if self._key("GEMINI_API_KEY")      else "Gemini ✗")
        parts.append("OpenRouter ✓"  if self._key("OPENROUTER_API_KEY")  else "OpenRouter ✗")
        parts.append("OpenAI ✓"      if self._key("OPENAI_API_KEY")      else "OpenAI ✗")
        parts.append("Anthropic ✓"   if self._key("ANTHROPIC_API_KEY")   else "Anthropic ✗")
        parts.append("Ollama (fallback)")
        print(f"🌐 Model Router initialised: {' | '.join(parts)}")
        pref = preferred_provider()
        if pref:
            print(f"⭐ Preferred provider for this run: {pref}")
            if not self.get_available_providers().get(pref):
                print(f"  ⚠️  No API key configured for {pref} — falling back to the normal order")
        elif os.getenv(PREFERRED_PROVIDER_ENV, "").strip():
            print(f"  ⚠️  Ignoring unknown {PREFERRED_PROVIDER_ENV}={os.getenv(PREFERRED_PROVIDER_ENV)!r}")


# ─────────────────────────────────────────────────────────────────────────────
#  Singleton
# ─────────────────────────────────────────────────────────────────────────────

_router_instance: Optional[ModelRouter] = None
_router_lock = threading.Lock()


def get_router() -> ModelRouter:
    """Get or create the shared ModelRouter instance."""
    global _router_instance
    if _router_instance is None:
        with _router_lock:
            if _router_instance is None:
                _router_instance = ModelRouter()
    return _router_instance


# ─────────────────────────────────────────────────────────────────────────────
#  CLI — run this file directly to inspect rankings or reset a model
#  Usage:
#    python model_router.py                  → show rankings
#    python model_router.py reset <key>      → clear cooldown for model key
# ─────────────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import sys as _sys
    router = get_router()
    import time as _time; _time.sleep(1)  # give background thread a moment
    if len(_sys.argv) >= 3 and _sys.argv[1] == "reset":
        router.reset_model(_sys.argv[2])
    elif len(_sys.argv) >= 2 and _sys.argv[1] == "refresh":
        router.refresh_models()
    else:
        router.print_rankings()


