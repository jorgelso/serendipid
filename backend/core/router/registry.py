"""
Static configuration of the model router: file locations, cooldown and
ranking constants, the pinned model ids, the --prefer provider switch, and
MODELS — the registry of every model the router can call.

Import from core.model_router, which re-exports everything here.
"""

import os
from typing import Optional, List, Dict, Any
from core.env_file import BACKEND_DIR

CONFIG_DIR    = BACKEND_DIR / "config"
RANKINGS_FILE = CONFIG_DIR / "model_rankings.json"
API_KEYS_FILE = CONFIG_DIR / ".api_keys"

# How long to cool-down a failing model before retrying (seconds)
MODEL_DOWN_COOLDOWN_S   = 300    # generic errors (5 min)
MODEL_RATE_LIMIT_COOLDOWN_S = 1800  # HTTP 429 rate-limit (30 min) — FreeRide approach
# Exponential moving average weight for response-time estimates
EMA_ALPHA = 0.3

# Cache file for dynamically discovered free OpenRouter models (FreeRide approach)
OPENROUTER_FREE_CACHE_FILE  = CONFIG_DIR / "openrouter_free_models.json"
OPENROUTER_FREE_CACHE_HOURS = 6   # re-fetch every 6 h
OPENROUTER_API_MODELS_URL   = "https://openrouter.ai/api/v1/models"

# Trusted providers — affects scoring weight for dynamic discovery (FreeRide)
TRUSTED_PROVIDERS = [
    "google", "meta-llama", "mistralai", "deepseek",
    "nvidia", "qwen", "microsoft", "allenai", "arcee-ai",
]

# Quality-score weights used to rank free OpenRouter models (FreeRide approach)
RANKING_WEIGHTS = {
    "context_length": 0.40,  # Longer = handle bigger payloads
    "capabilities":   0.30,  # Vision / tools / structured output
    "recency":        0.20,  # Newer models = better perf
    "provider_trust": 0.10,  # Prefer known providers
}

# The OpenAI model used for the router's primary "openai" provider slot —
# text, vision, chat, and batch-mode summary requests all resolve to this
# one value, so switching models is a single config change rather than
# several. Any OpenAI chat model with vision that accepts the request shape
# built by _openai_chat_params() works. GPT-4.1, the previous default, is
# shut down by OpenAI on 2027-01-14. GPT-6.2 Sol replaced it because it
# assigns categories about as well; the cheaper Luna and Terra models
# dropped "art, design & photography" from many creative posts.
# Override with OPENAI_TEXT_MODEL=<model id> to switch. NOTE: importance
# and eloquence scoring do NOT use this — see IMPORTANCE_MODEL and
# ELOQUENCE_MODEL below.
OPENAI_TEXT_MODEL = os.getenv("OPENAI_TEXT_MODEL", "gpt-6.2-sol")

# Pinned model for importance scoring specifically — independent of
# OPENAI_TEXT_MODEL, same reasoning as core/study_guide.py's
# STUDY_GUIDE_MODEL pin. Importance scoring needs a specific known-good
# model for consistent judgment across posts, not whichever model
# OPENAI_TEXT_MODEL currently resolves to for the rest of the app. Change
# here, not via an env var, if this ever needs to move off GPT-5.6 Luna.
IMPORTANCE_MODEL = "gpt-5.6-luna"

# Pinned model for eloquence judging (core/eloquence.py), for the same
# reason: verdicts are only comparable when one model made them. Replaced
# gpt-4.1 in December 2026 after a comparison on posts with a human verdict.
ELOQUENCE_MODEL = "gpt-5.6-luna"

# The Anthropic (Claude) model used for the router's "anthropic" provider
# slot — text, vision, and chat all resolve to this one value, same
# single-knob shape as OPENAI_TEXT_MODEL above. Sits right behind OpenAI in
# every task's default order (base_priority 0.25 for text/vision — below
# OpenAI's 0, above Groq's 0.5). Override with ANTHROPIC_TEXT_MODEL.
ANTHROPIC_TEXT_MODEL = os.getenv("ANTHROPIC_TEXT_MODEL", "claude-sonnet-5-5")
ANTHROPIC_API_VERSION = "2023-06-01"

# Per-run provider preference (`--prefer anthropic` on start.py / api.py).
# Carried in an env var rather than router state so it reaches every process
# that builds its own router — uvicorn's --reload child and each main.py
# analysis subprocess inherit it. A preferred provider's models get
# PREFERRED_PROVIDER_BOOST subtracted from their effective priority, so they
# always rank first (still latency-ordered among themselves) and everything
# else keeps its usual order as fallback. The pinned paths
# (generate_openai_only_text, batch mode) ignore it; generate_importance_text
# honors --prefer anthropic by pinning to ANTHROPIC_TEXT_MODEL instead.
PREFERRED_PROVIDER_ENV = "SERENDIPID_PREFERRED_PROVIDER"
PROVIDERS = ("openai", "anthropic", "groq", "gemini", "openrouter", "ollama")
PREFERRED_PROVIDER_BOOST = 1000


def preferred_provider() -> Optional[str]:
    """The provider chosen with --prefer for this run, or None."""
    v = os.getenv(PREFERRED_PROVIDER_ENV, "").strip().lower()
    return v if v in PROVIDERS else None


def preferred_provider_from_argv(argv: List[str]) -> Optional[str]:
    """Consume `--prefer <provider>` / `--prefer=<provider>` from argv (in
    place) and export it to the environment. Returns the provider, or None
    if the flag wasn't given. Raises ValueError for a missing/unknown name."""
    for i, arg in enumerate(argv):
        if arg == "--prefer" or arg.startswith("--prefer="):
            if arg == "--prefer":
                if i + 1 >= len(argv):
                    raise ValueError(f"--prefer needs a provider: {', '.join(PROVIDERS)}")
                value = argv[i + 1]
                del argv[i:i + 2]
            else:
                value = arg.split("=", 1)[1]
                del argv[i]
            value = value.strip().lower()
            if value not in PROVIDERS:
                raise ValueError(
                    f"Unknown provider '{value}' for --prefer. Choose one of: {', '.join(PROVIDERS)}"
                )
            os.environ[PREFERRED_PROVIDER_ENV] = value
            return value
    return None

# ─────────────────────────────────────────────────────────────────────────────
#  MODEL REGISTRY
#  Each entry defines the key, provider, model ID, task type, and base priority.
#  base_priority: lower = preferred.  100+ = local last-resort.
# ─────────────────────────────────────────────────────────────────────────────

MODELS: List[Dict[str, Any]] = [
    # ── TEXT ─────────────────────────────────────────────────────────────────
    {
        "key": "openai_gpt41",
        "provider": "openai",
        "model_id": OPENAI_TEXT_MODEL,
        "type": "text",
        "base_priority": 0,
        "desc": f"OpenAI {OPENAI_TEXT_MODEL} — primary provider (paid, tried first when configured)",
    },
    {
        "key": "anthropic_claude",
        "provider": "anthropic",
        "model_id": ANTHROPIC_TEXT_MODEL,
        "type": "text",
        "base_priority": 0.25,
        "desc": f"Anthropic {ANTHROPIC_TEXT_MODEL} — second provider (paid, tried right after OpenAI when configured)",
    },
    {
        "key": "groq_gpt_oss_20b",
        "provider": "groq",
        "model_id": "openai/gpt-oss-20b",
        "type": "text",
        "base_priority": 0.5,
        "desc": "Groq GPT-OSS 20B — fastest model on Groq at 1000 t/s",
    },
    {
        "key": "groq_llama33_70b",
        "provider": "groq",
        "model_id": "llama-3.3-70b-versatile",
        "type": "text",
        "base_priority": 1,
        "desc": "Groq LLaMA-3.3 70B — strong quality, 280 t/s",
    },
    {
        "key": "groq_llama4_scout",
        "provider": "groq",
        "model_id": "meta-llama/llama-4-scout-17b-16e-instruct",
        "type": "text",
        "base_priority": 1.5,
        "desc": "Groq Llama-4 Scout 17B — multimodal, 750 t/s (preview)",
    },
    {
        "key": "groq_llama31_8b",
        "provider": "groq",
        "model_id": "llama-3.1-8b-instant",
        "type": "text",
        "base_priority": 2,
        "desc": "Groq LLaMA-3.1 8B — ultra-fast at 560 t/s, great for summaries",
    },
    {
        "key": "groq_qwen3_32b",
        "provider": "groq",
        "model_id": "qwen/qwen3-32b",
        "type": "text",
        "base_priority": 2.5,
        "desc": "Groq Qwen3-32B — strong reasoning, 400 t/s (preview)",
    },
    {
        "key": "groq_gpt_oss_120b",
        "provider": "groq",
        "model_id": "openai/gpt-oss-120b",
        "type": "text",
        "base_priority": 3,
        "desc": "Groq GPT-OSS 120B — flagship 120B model, 500 t/s",
    },
    {
        "key": "groq_gemma2_9b",
        "provider": "groq",
        "model_id": "gemma2-9b-it",
        "type": "text",
        "base_priority": 3.5,
        "desc": "Groq Gemma-2 9B (deprecated fallback)",
    },
    {
        "key": "groq_deepseek_r1_32b",
        "provider": "groq",
        "model_id": "deepseek-r1-distill-qwen-32b",
        "type": "text",
        "base_priority": 3.8,
        "desc": "Groq DeepSeek-R1 Distill Qwen-32B — reasoning (deprecated fallback)",
    },
    {
        "key": "gemini_25_flash",
        "provider": "gemini",
        "model_id": "gemini-2.5-flash",
        "type": "text",
        "base_priority": 4,
        "desc": "Gemini 2.5 Flash — best price-performance, low-latency with reasoning",
    },
    {
        "key": "gemini_25_flash_lite",
        "provider": "gemini",
        "model_id": "gemini-2.5-flash-lite",
        "type": "text",
        "base_priority": 4.5,
        "desc": "Gemini 2.5 Flash-Lite — fastest & most budget-friendly in 2.5 family",
    },
    {
        "key": "gemini_25_pro",
        "provider": "gemini",
        "model_id": "gemini-2.5-pro",
        "type": "text",
        "base_priority": 5,
        "desc": "Gemini 2.5 Pro — most advanced 2.5, deep reasoning & coding",
    },
    {
        "key": "gemini_3_flash",
        "provider": "gemini",
        "model_id": "gemini-3-flash-preview",
        "type": "text",
        "base_priority": 5.5,
        "desc": "Gemini 3 Flash Preview — frontier-class, rivals larger models",
    },
    {
        "key": "gemini_3_pro",
        "provider": "gemini",
        "model_id": "gemini-3-pro-preview",
        "type": "text",
        "base_priority": 6,
        "desc": "Gemini 3 Pro Preview — state-of-the-art reasoning & multimodal",
    },
    {
        "key": "gemini_31_pro",
        "provider": "gemini",
        "model_id": "gemini-3.1-pro-preview",
        "type": "text",
        "base_priority": 6.5,
        "desc": "Gemini 3.1 Pro Preview — most advanced, agentic & vibe coding",
    },
    # ── Deprecated Gemini models (kept as deep fallbacks) ────────────────────
    {
        "key": "gemini_20_flash",
        "provider": "gemini",
        "model_id": "gemini-2.0-flash",
        "type": "text",
        "base_priority": 7,
        "desc": "Gemini 2.0 Flash (deprecated — fallback only)",
    },
    {
        "key": "gemini_20_flash_lite",
        "provider": "gemini",
        "model_id": "gemini-2.0-flash-lite",
        "type": "text",
        "base_priority": 7.5,
        "desc": "Gemini 2.0 Flash-Lite (deprecated — fallback only)",
    },
    {
        "key": "gemini_15_flash",
        "provider": "gemini",
        "model_id": "gemini-1.5-flash",
        "type": "text",
        "base_priority": 8,
        "desc": "Gemini 1.5 Flash (deprecated — fallback only)",
    },
    {
        "key": "openrouter_llama33_70b",
        "provider": "openrouter",
        "model_id": "meta-llama/llama-3.3-70b-instruct:free",
        "type": "text",
        "base_priority": 7,
        "desc": "OpenRouter LLaMA-3.3 70B (free, 128K ctx)",
    },
    {
        "key": "openrouter_deepseek_r1_0528",
        "provider": "openrouter",
        "model_id": "deepseek/deepseek-r1-0528:free",
        "type": "text",
        "base_priority": 7.5,
        "desc": "OpenRouter DeepSeek R1-0528 (free, 163K ctx) — latest reasoning model",
    },
    {
        "key": "openrouter_qwen3_235b",
        "provider": "openrouter",
        "model_id": "qwen/qwen3-235b-a22b-thinking-2507:free",
        "type": "text",
        "base_priority": 8,
        "desc": "OpenRouter Qwen3-235B Thinking (free, 131K ctx) — frontier reasoning",
    },
    {
        "key": "openrouter_hermes3_405b",
        "provider": "openrouter",
        "model_id": "nousresearch/hermes-3-llama-3.1-405b:free",
        "type": "text",
        "base_priority": 8.5,
        "desc": "OpenRouter Hermes-3 LLaMA-3.1 405B (free, 131K ctx)",
    },
    {
        "key": "openrouter_gpt_oss_120b",
        "provider": "openrouter",
        "model_id": "openai/gpt-oss-120b:free",
        "type": "text",
        "base_priority": 9,
        "desc": "OpenRouter GPT-OSS 120B (free, 131K ctx)",
    },
    {
        "key": "openrouter_gpt_oss_20b",
        "provider": "openrouter",
        "model_id": "openai/gpt-oss-20b:free",
        "type": "text",
        "base_priority": 9.5,
        "desc": "OpenRouter GPT-OSS 20B (free, 131K ctx)",
    },
    {
        "key": "openrouter_stepfun_flash",
        "provider": "openrouter",
        "model_id": "stepfun/step-3.5-flash:free",
        "type": "text",
        "base_priority": 10,
        "desc": "OpenRouter StepFun Step-3.5 Flash (free, 256K ctx)",
    },
    {
        "key": "openrouter_nemotron_30b",
        "provider": "openrouter",
        "model_id": "nvidia/nemotron-3-nano-30b-a3b:free",
        "type": "text",
        "base_priority": 10.5,
        "desc": "OpenRouter NVIDIA Nemotron-3 Nano 30B (free, 256K ctx)",
    },
    {
        "key": "openrouter_qwen3_next_80b",
        "provider": "openrouter",
        "model_id": "qwen/qwen3-next-80b-a3b-instruct:free",
        "type": "text",
        "base_priority": 11,
        "desc": "OpenRouter Qwen3-Next 80B (free, 262K ctx)",
    },
    {
        "key": "openrouter_gemma3_27b",
        "provider": "openrouter",
        "model_id": "google/gemma-3-27b-it:free",
        "type": "text",
        "base_priority": 11.5,
        "desc": "OpenRouter Gemma-3 27B (free, 131K ctx) — also vision capable",
    },
    {
        "key": "openrouter_mistral_small31",
        "provider": "openrouter",
        "model_id": "mistralai/mistral-small-3.1-24b-instruct:free",
        "type": "text",
        "base_priority": 12,
        "desc": "OpenRouter Mistral Small 3.1 24B (free, 128K ctx) — also vision capable",
    },
    {
        "key": "openrouter_glm45_air",
        "provider": "openrouter",
        "model_id": "z-ai/glm-4.5-air:free",
        "type": "text",
        "base_priority": 12.5,
        "desc": "OpenRouter GLM-4.5 Air (free, 131K ctx)",
    },
    {
        "key": "openrouter_dolphin_venice",
        "provider": "openrouter",
        "model_id": "cognitivecomputations/dolphin-mistral-24b-venice-edition:free",
        "type": "text",
        "base_priority": 13,
        "desc": "OpenRouter Dolphin Mistral 24B Venice Edition (free, 32K ctx)",
    },
    {
        "key": "local_qwen3",
        "provider": "ollama",
        "model_id": "qwen3-vl:4b",
        "type": "text",
        "base_priority": 100,
        "desc": "Local Ollama Qwen3-VL 4B — LAST RESORT (requires Ollama running)",
    },

    # ── VISION ───────────────────────────────────────────────────────────────
    {
        "key": "openai_gpt41_vision",
        "provider": "openai",
        "model_id": OPENAI_TEXT_MODEL,
        "type": "vision",
        "base_priority": 0,
        "desc": f"OpenAI {OPENAI_TEXT_MODEL} Vision — primary provider (paid, tried first when configured)",
    },
    {
        "key": "anthropic_claude_vision",
        "provider": "anthropic",
        "model_id": ANTHROPIC_TEXT_MODEL,
        "type": "vision",
        "base_priority": 0.25,
        "desc": f"Anthropic {ANTHROPIC_TEXT_MODEL} Vision — second provider (paid, tried right after OpenAI when configured)",
    },
    {
        "key": "gemini_25_flash_vision",
        "provider": "gemini",
        "model_id": "gemini-2.5-flash",
        "type": "vision",
        "base_priority": 1,
        "desc": "Gemini 2.5 Flash Vision — best price-performance multimodal",
    },
    {
        "key": "gemini_25_flash_lite_vision",
        "provider": "gemini",
        "model_id": "gemini-2.5-flash-lite",
        "type": "vision",
        "base_priority": 1.5,
        "desc": "Gemini 2.5 Flash-Lite Vision — fastest multimodal",
    },
    {
        "key": "gemini_25_pro_vision",
        "provider": "gemini",
        "model_id": "gemini-2.5-pro",
        "type": "vision",
        "base_priority": 2,
        "desc": "Gemini 2.5 Pro Vision — advanced multimodal understanding",
    },
    {
        "key": "gemini_3_flash_vision",
        "provider": "gemini",
        "model_id": "gemini-3-flash-preview",
        "type": "vision",
        "base_priority": 2.5,
        "desc": "Gemini 3 Flash Preview Vision — frontier-class multimodal",
    },
    {
        "key": "gemini_3_pro_vision",
        "provider": "gemini",
        "model_id": "gemini-3-pro-preview",
        "type": "vision",
        "base_priority": 3,
        "desc": "Gemini 3 Pro Preview Vision — state-of-the-art multimodal reasoning",
    },
    {
        "key": "gemini_31_pro_vision",
        "provider": "gemini",
        "model_id": "gemini-3.1-pro-preview",
        "type": "vision",
        "base_priority": 3.5,
        "desc": "Gemini 3.1 Pro Preview Vision — most advanced multimodal",
    },
    # ── Deprecated Gemini vision models (kept as deep fallbacks) ─────────────
    {
        "key": "gemini_20_flash_vision",
        "provider": "gemini",
        "model_id": "gemini-2.0-flash",
        "type": "vision",
        "base_priority": 4,
        "desc": "Gemini 2.0 Flash Vision (deprecated — fallback only)",
    },
    {
        "key": "gemini_20_flash_lite_vision",
        "provider": "gemini",
        "model_id": "gemini-2.0-flash-lite",
        "type": "vision",
        "base_priority": 4.5,
        "desc": "Gemini 2.0 Flash-Lite Vision (deprecated — fallback only)",
    },
    {
        "key": "gemini_15_flash_vision",
        "provider": "gemini",
        "model_id": "gemini-1.5-flash",
        "type": "vision",
        "base_priority": 4.8,
        "desc": "Gemini 1.5 Flash Vision (deprecated — fallback only)",
    },
    {
        "key": "groq_llama4_scout_vision",
        "provider": "groq",
        "model_id": "meta-llama/llama-4-scout-17b-16e-instruct",
        "type": "vision",
        "base_priority": 5,
        "desc": "Groq Llama-4 Scout 17B Vision — multimodal, 750 t/s (preview)",
    },
    {
        "key": "groq_vision_11b",
        "provider": "groq",
        "model_id": "llama-3.2-11b-vision-preview",
        "type": "vision",
        "base_priority": 5.5,
        "desc": "Groq LLaMA-3.2 11B Vision (deprecated fallback)",
    },
    {
        "key": "groq_vision_90b",
        "provider": "groq",
        "model_id": "llama-3.2-90b-vision-preview",
        "type": "vision",
        "base_priority": 6,
        "desc": "Groq LLaMA-3.2 90B Vision — highest quality Groq vision (deprecated fallback)",
    },
    {
        "key": "openrouter_qwen3_vl_235b",
        "provider": "openrouter",
        "model_id": "qwen/qwen3-vl-235b-a22b-thinking:free",
        "type": "vision",
        "base_priority": 7,
        "desc": "OpenRouter Qwen3-VL 235B Vision (free, 131K ctx) — flagship vision model",
    },
    {
        "key": "openrouter_qwen3_vl_30b",
        "provider": "openrouter",
        "model_id": "qwen/qwen3-vl-30b-a3b-thinking:free",
        "type": "vision",
        "base_priority": 7.5,
        "desc": "OpenRouter Qwen3-VL 30B Vision (free, 131K ctx)",
    },
    {
        "key": "openrouter_nvidia_vl",
        "provider": "openrouter",
        "model_id": "nvidia/nemotron-nano-12b-v2-vl:free",
        "type": "vision",
        "base_priority": 8,
        "desc": "OpenRouter NVIDIA Nemotron-Nano 12B VL (free, 128K ctx) — supports video",
    },
    {
        "key": "openrouter_gemma3_vision",
        "provider": "openrouter",
        "model_id": "google/gemma-3-27b-it:free",
        "type": "vision",
        "base_priority": 8.5,
        "desc": "OpenRouter Gemma-3 27B Vision (free, 131K ctx)",
    },
    {
        "key": "openrouter_mistral_vision",
        "provider": "openrouter",
        "model_id": "mistralai/mistral-small-3.1-24b-instruct:free",
        "type": "vision",
        "base_priority": 9,
        "desc": "OpenRouter Mistral Small 3.1 24B Vision (free, 128K ctx)",
    },
    {
        "key": "local_qwen3_vl",
        "provider": "ollama",
        "model_id": "qwen3-vl:4b",
        "type": "vision",
        "base_priority": 100,
        "desc": "Local Ollama Qwen3-VL 4B — LAST RESORT (requires Ollama running)",
    },

    # ── CHAT (RAG chatbot answer generation) ────────────────────────────────
    # Deliberately separate from the "text" task's provider order/keys above
    # — the chatbot always tries Gemini, then OpenAI (its own dedicated
    # OPENAI_CHAT_API_KEY, kept independent from OPENAI_API_KEY which is used
    # for analysis summaries and embeddings), then Anthropic, then local Ollama.
    {
        "key": "chat_gemini_flash",
        "provider": "gemini",
        "model_id": "gemini-2.5-flash",
        "type": "chat",
        "base_priority": 0,
        "desc": "Gemini 2.5 Flash — primary provider for RAG chatbot answers",
    },
    {
        "key": "chat_openai_gpt41",
        "provider": "openai",
        "model_id": OPENAI_TEXT_MODEL,
        "type": "chat",
        "base_priority": 1,
        "key_name": "OPENAI_CHAT_API_KEY",
        "desc": f"OpenAI {OPENAI_TEXT_MODEL} (dedicated chatbot key) — second fallback for RAG chatbot",
    },
    {
        "key": "chat_anthropic_claude",
        "provider": "anthropic",
        "model_id": ANTHROPIC_TEXT_MODEL,
        "type": "chat",
        "base_priority": 1.5,
        "desc": f"Anthropic {ANTHROPIC_TEXT_MODEL} — fallback after OpenAI for RAG chatbot",
    },
    {
        "key": "chat_local_qwen3",
        "provider": "ollama",
        "model_id": "qwen3-vl:4b",
        "type": "chat",
        "base_priority": 2,
        "desc": "Local Ollama — LAST RESORT for RAG chatbot (requires Ollama running)",
    },
]

MODELS_BY_KEY: Dict[str, Dict] = {m["key"]: m for m in MODELS}


def _has_image_input(m: Dict) -> bool:
    """Return True if an OpenRouter model object supports image (vision) input."""
    arch = m.get("architecture", {})
    # OpenRouter returns input_modalities as a list, e.g. ["text", "image"]
    mods: Any = arch.get("input_modalities") or arch.get("modality") or ""
    if isinstance(mods, list):
        return "image" in mods
    return "image" in str(mods)
