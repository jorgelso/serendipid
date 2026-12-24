"""
Discovery, scoring and periodic refresh of free OpenRouter models (the "dynamic" fallbacks).

A mixin of core.model_router.ModelRouter. Methods here use self._key(),
self._state and the other attributes ModelRouter sets up.
"""

import json
import time
from typing import List, Dict
from datetime import datetime
from core.router.registry import (
    MODELS_BY_KEY,
    OPENROUTER_API_MODELS_URL,
    OPENROUTER_FREE_CACHE_FILE,
    OPENROUTER_FREE_CACHE_HOURS,
    RANKING_WEIGHTS,
    TRUSTED_PROVIDERS,
    _has_image_input,
)


class FreeModelsMixin:
    def _score_openrouter_model(self, m: Dict) -> float:
        """
        Score an OpenRouter model 0-1 for quality ranking.
        Factors: context length (40%), capabilities (30%), recency (20%), provider trust (10%).
        Based on FreeRide's ranking algorithm.
        """
        score = 0.0
        # Context length: normalise to 1M tokens
        ctx = m.get("context_length", 0)
        score += min(ctx / 1_000_000, 1.0) * RANKING_WEIGHTS["context_length"]
        # Capabilities: normalise to 10 supported parameters
        caps = m.get("supported_parameters", [])
        score += min(len(caps) / 10, 1.0) * RANKING_WEIGHTS["capabilities"]
        # Recency: newer = better (scores 1 at launch, decays to 0 over 1 year)
        created = m.get("created", 0)
        if created:
            days_old = (time.time() - created) / 86400
            score += max(0.0, 1.0 - days_old / 365) * RANKING_WEIGHTS["recency"]
        # Provider trust
        model_id = m.get("id", "")
        provider = model_id.split("/")[0] if "/" in model_id else ""
        if provider in TRUSTED_PROVIDERS:
            trust_idx = TRUSTED_PROVIDERS.index(provider)
            score += (1 - trust_idx / len(TRUSTED_PROVIDERS)) * RANKING_WEIGHTS["provider_trust"]
        return score

    def _auto_refresh_loop(self):
        """Run _refresh_openrouter_models once immediately, then repeat every OPENROUTER_FREE_CACHE_HOURS."""
        while True:
            try:
                self._refresh_openrouter_models()
            except Exception as e:
                print(f"??  OpenRouter auto-refresh error: {e}")
            time.sleep(OPENROUTER_FREE_CACHE_HOURS * 3600)

    def _refresh_openrouter_models(self):
        """
        Fetch free models from OpenRouter API, score & rank them, cache to disk,
        and inject the top models into self._dynamic_models for routing.
        Called by _auto_refresh_loop every OPENROUTER_FREE_CACHE_HOURS; safe to call manually.
        Based on FreeRide's fetch_all_models + filter_free_models + rank_free_models.
        """
        api_key = self._key("OPENROUTER_API_KEY")
        if not api_key:
            return  # No key → skip

        # Check cache freshness
        try:
            if OPENROUTER_FREE_CACHE_FILE.exists():
                cache = json.loads(OPENROUTER_FREE_CACHE_FILE.read_text())
                cached_at = datetime.fromisoformat(cache.get("cached_at", "2000-01-01"))
                if (datetime.utcnow() - cached_at).total_seconds() < OPENROUTER_FREE_CACHE_HOURS * 3600:
                    models = cache.get("models", [])
                    self._inject_dynamic_models(models)
                    vision_count = sum(1 for m in models if _has_image_input(m))
                    next_refresh_m = int(
                        (OPENROUTER_FREE_CACHE_HOURS * 3600
                         - (datetime.utcnow() - cached_at).total_seconds()) / 60
                    )
                    print(f"🔄 OpenRouter free models: loaded {len(models)} from cache "
                          f"({vision_count} vision-capable) — next refresh in ~{next_refresh_m}m")
                    return
        except Exception:
            pass

        # Fetch from API
        try:
            import requests as _req
            resp = _req.get(
                OPENROUTER_API_MODELS_URL,
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                timeout=30,
            )
            resp.raise_for_status()
            all_models = resp.json().get("data", [])
        except Exception as e:
            print(f"⚠️  OpenRouter free model discovery failed: {e}")
            return

        # Filter for free models (pricing.prompt == 0 or :free suffix)
        free_models = []
        for m in all_models:
            mid = m.get("id", "")
            pricing = m.get("pricing", {})
            try:
                if float(pricing.get("prompt", 1)) == 0:
                    free_models.append(m)
                    continue
            except (TypeError, ValueError):
                pass
            if ":free" in mid and m not in free_models:
                free_models.append(m)

        # Score and rank
        scored = sorted(free_models, key=self._score_openrouter_model, reverse=True)
        # Take top 30 across all types (text + vision-capable)
        top = scored[:30]

        # Persist cache
        try:
            OPENROUTER_FREE_CACHE_FILE.write_text(json.dumps({
                "cached_at": datetime.utcnow().isoformat(),
                "models": top,
            }, indent=2))
        except Exception:
            pass

        self._inject_dynamic_models(top)
        vision_count = sum(
            1 for m in top
            if _has_image_input(m)
        )
        print(f"🔄 OpenRouter free models: discovered & ranked {len(top)} models ({vision_count} vision-capable) — next refresh in {OPENROUTER_FREE_CACHE_HOURS}h")

    def _inject_dynamic_models(self, raw_models: List[Dict]):
        """
        Convert raw OpenRouter API model objects into routing entries and
        add them to self._dynamic_models with priorities starting at 20
        (after all hardcoded models, so they serve as additional fallbacks).
        Models already in the static MODELS_BY_KEY are skipped.
        Vision-capable models get an additional entry with type='vision'.
        """
        static_model_ids = {mm["model_id"] for mm in MODELS_BY_KEY.values()}
        with self._dynamic_models_lock:
            self._dynamic_models.clear()
            for i, m in enumerate(raw_models):
                mid = m.get("id", "")
                if not mid:
                    continue
                safe_id = mid.replace("/", "_").replace(":", "_").replace(".", "_")
                model_id_free = mid if ":free" in mid else f"{mid}:free"
                score = self._score_openrouter_model(m)
                is_vision = _has_image_input(m)
                base_p = 20 + i

                # Text entry — skip if already a static entry
                if mid not in static_model_ids:
                    key = f"dyn_{safe_id}"
                    entry = {
                        "key": key,
                        "provider": "openrouter",
                        "model_id": model_id_free,
                        "type": "text",
                        "base_priority": base_p,
                        "desc": f"[Dynamic] {mid} — score={score:.3f}",
                    }
                    self._dynamic_models[key] = entry
                    if key not in self._state:
                        self._state[key] = self._default_model_state_dynamic(key, base_p)

                # Vision entry — inject if vision-capable and not already in static vision models
                if is_vision:
                    static_vision_ids = {
                        mm["model_id"] for mm in MODELS_BY_KEY.values() if mm["type"] == "vision"
                    }
                    if mid not in static_vision_ids:
                        vkey = f"dyn_v_{safe_id}"
                        ventry = {
                            "key": vkey,
                            "provider": "openrouter",
                            "model_id": model_id_free,
                            "type": "vision",
                            "base_priority": base_p,
                            "desc": f"[Dynamic-Vision] {mid} — score={score:.3f}",
                        }
                        self._dynamic_models[vkey] = ventry
                        if vkey not in self._state:
                            self._state[vkey] = self._default_model_state_dynamic(vkey, base_p)
