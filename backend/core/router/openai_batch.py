"""
OpenAI Batch API: building requests, submitting a job, reading its status and results (ANALYSIS_MODE=batch).

A mixin of core.model_router.ModelRouter. Methods here use self._key(),
self._state and the other attributes ModelRouter sets up.
"""

import json
from typing import Optional, List, Dict
from core.router.registry import OPENAI_TEXT_MODEL


class OpenAIBatchMixin:
    # ── OpenAI Batch API (ANALYSIS_MODE=batch) ───────────────────────────────────
    # Batch mode is OpenAI-only by construction — no other configured provider
    # (Groq/Gemini/OpenRouter/Ollama) has an equivalent async batch endpoint —
    # so, like generate_importance_text() above, these bypass _ranked_models()
    # entirely rather than trying to generalize across providers that don't
    # support this. One JSONL line per submission (one shortcode's request),
    # not accumulated multi-item batches — simpler, and OpenAI's ~50% batch
    # discount applies per-request regardless of how many requests share a job.

    def build_batch_chat_request(self, custom_id: str, prompt: str, model_id: str = OPENAI_TEXT_MODEL) -> Dict:
        """One /v1/chat/completions batch request line, body mirrors _openai_text()."""
        return {
            "custom_id": custom_id,
            "method": "POST",
            "url": "/v1/chat/completions",
            "body": {
                "model": model_id,
                "messages": [{"role": "user", "content": prompt}],
                **self._openai_chat_params(model_id),
            },
        }

    def build_batch_vision_request(self, custom_id: str, prompt: str, images_b64: List[str],
                                    model_id: str = "gpt-4.1") -> Dict:
        """One /v1/chat/completions batch request line for a vision call,
        body mirrors _openai_vision() (multimodal content: images + text)."""
        content: List[Dict] = []
        for b64 in images_b64:
            content.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{b64}"},
            })
        content.append({"type": "text", "text": prompt})
        return {
            "custom_id": custom_id,
            "method": "POST",
            "url": "/v1/chat/completions",
            "body": {
                "model": model_id,
                "messages": [{"role": "user", "content": content}],
                "max_tokens": 4000,
                "temperature": 0.7,
            },
        }

    def build_batch_embedding_request(self, custom_id: str, text: str,
                                       model_id: str = "text-embedding-3-small") -> Dict:
        """One /v1/embeddings batch request line, body mirrors generate_embedding()."""
        return {
            "custom_id": custom_id,
            "method": "POST",
            "url": "/v1/embeddings",
            "body": {"model": model_id, "input": text[:8000]},
        }

    def submit_openai_batch(self, requests_list: List[Dict], endpoint: str) -> str:
        """
        Upload `requests_list` (each built by build_batch_chat_request /
        build_batch_embedding_request) as a JSONL file and submit it as an
        OpenAI Batch API job targeting `endpoint` (exactly one of
        "/v1/chat/completions" or "/v1/embeddings" — a batch job is
        single-endpoint, mixed request types must be submitted separately).
        Returns the batch id. Raises RuntimeError on failure — batch mode has
        no fallback provider to try next.
        """
        import requests
        api_key = self._key("OPENAI_API_KEY")
        if not api_key:
            raise RuntimeError("OPENAI_API_KEY not configured — batch mode requires OpenAI.")

        jsonl_body = "\n".join(json.dumps(r) for r in requests_list).encode("utf-8")
        file_resp = requests.post(
            "https://api.openai.com/v1/files",
            headers={"Authorization": f"Bearer {api_key}"},
            files={"file": ("batch_input.jsonl", jsonl_body, "application/jsonl")},
            data={"purpose": "batch"},
            timeout=60,
        )
        file_resp.raise_for_status()
        input_file_id = file_resp.json()["id"]

        batch_resp = requests.post(
            "https://api.openai.com/v1/batches",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "input_file_id": input_file_id,
                "endpoint": endpoint,
                "completion_window": "24h",
            },
            timeout=30,
        )
        batch_resp.raise_for_status()
        return batch_resp.json()["id"]

    def get_batch_status(self, batch_id: str) -> Dict:
        """GET /v1/batches/{id} — raw response so callers branch on `status`
        themselves (validating|in_progress|finalizing|completed|failed|expired|cancelled)."""
        import requests
        resp = requests.get(
            f"https://api.openai.com/v1/batches/{batch_id}",
            headers={"Authorization": f"Bearer {self._key('OPENAI_API_KEY')}"},
            timeout=30,
        )
        resp.raise_for_status()
        return resp.json()

    def get_batch_results(self, batch_id: str) -> List[Dict]:
        """
        For a batch whose status is terminal, fetch and parse its output file
        (successful requests) and, if present, its error file (per-request
        failures within an otherwise-completed batch). Returns the raw parsed
        JSONL rows — each {"custom_id": ..., "response": {...}} or
        {"custom_id": ..., "error": {...}}. Callers extract endpoint-specific
        content via extract_batch_chat_text()/extract_batch_embedding().
        """
        import requests
        api_key = self._key("OPENAI_API_KEY")
        status = self.get_batch_status(batch_id)
        rows: List[Dict] = []
        for file_field in ("output_file_id", "error_file_id"):
            file_id = status.get(file_field)
            if not file_id:
                continue
            resp = requests.get(
                f"https://api.openai.com/v1/files/{file_id}/content",
                headers={"Authorization": f"Bearer {api_key}"},
                timeout=60,
            )
            resp.raise_for_status()
            for line in resp.text.strip().splitlines():
                if line.strip():
                    rows.append(json.loads(line))
        return rows

    def extract_batch_chat_text(self, result_row: Dict) -> Optional[str]:
        """Pull the chat-completion content out of one get_batch_results() row, or None on error."""
        try:
            return result_row["response"]["body"]["choices"][0]["message"]["content"].strip()
        except (KeyError, IndexError, TypeError):
            return None

    def extract_batch_embedding(self, result_row: Dict) -> Optional[List[float]]:
        """Pull the embedding vector out of one get_batch_results() row, or None on error."""
        try:
            return result_row["response"]["body"]["data"][0]["embedding"]
        except (KeyError, IndexError, TypeError):
            return None
