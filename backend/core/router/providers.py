"""
One method per provider call: Groq, Gemini, OpenRouter, OpenAI, Anthropic and local Ollama, text and vision.

A mixin of core.model_router.ModelRouter. Methods here use self._key(),
self._state and the other attributes ModelRouter sets up.
"""

from typing import Optional, List, Dict, Any
from core.router.registry import ANTHROPIC_API_VERSION


class ProvidersMixin:
    # ── Provider implementations ───────────────────────────────────────────────

    def _groq_text(self, model_id: str, prompt: str) -> str:
        from groq import Groq
        client = Groq(api_key=self._key("GROQ_API_KEY"))
        r = client.chat.completions.create(
            model=model_id,
            messages=[{"role": "user", "content": prompt}],
            max_tokens=4000,
            temperature=0.7,
        )
        return r.choices[0].message.content.strip()

    def _groq_vision(self, model_id: str, prompt: str, images_b64: List[str]) -> str:
        from groq import Groq
        client = Groq(api_key=self._key("GROQ_API_KEY"))
        # Groq vision: send up to 1 image (11b model limit)
        content: List[Dict] = []
        for b64 in images_b64[:1]:  # Groq supports 1 image per request
            content.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{b64}"},
            })
        content.append({"type": "text", "text": prompt})
        r = client.chat.completions.create(
            model=model_id,
            messages=[{"role": "user", "content": content}],
            max_tokens=4000,
            temperature=0.7,
        )
        return r.choices[0].message.content.strip()

    def _gemini_text(self, model_id: str, prompt: str) -> str:
        from google import genai
        from google.genai import types as gtypes
        client = genai.Client(api_key=self._key("GEMINI_API_KEY"))
        r = client.models.generate_content(
            model=model_id,
            contents=[prompt],
            config=gtypes.GenerateContentConfig(max_output_tokens=4000, temperature=0.7),
        )
        return r.text.strip()

    def _gemini_vision(self, model_id: str, prompt: str, images_b64: List[str]) -> str:
        from google import genai
        from google.genai import types as gtypes
        import base64
        client = genai.Client(api_key=self._key("GEMINI_API_KEY"))
        parts: List[Any] = [
            gtypes.Part.from_bytes(data=base64.b64decode(b64), mime_type="image/jpeg")
            for b64 in images_b64
        ]
        parts.append(prompt)
        r = client.models.generate_content(
            model=model_id,
            contents=parts,
            config=gtypes.GenerateContentConfig(max_output_tokens=4000, temperature=0.7),
        )
        return r.text.strip()

    def _openrouter_text(self, model_id: str, prompt: str) -> str:
        import requests
        resp = requests.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {self._key('OPENROUTER_API_KEY')}",
                "HTTP-Referer": "https://github.com/serendipid",
                "X-Title": "Serendipid",
                "Content-Type": "application/json",
            },
            json={
                "model": model_id,
                "messages": [{"role": "user", "content": prompt}],
                "max_tokens": 4000,
                "temperature": 0.7,
                "route": "fallback",  # Nexlify uptime-optimizer: auto-fallback on provider failures
            },
            timeout=60,
        )
        if resp.status_code == 429:
            raise Exception(f"429 rate limit: {resp.text[:200]}")
        resp.raise_for_status()
        return resp.json()["choices"][0]["message"]["content"].strip()

    def _openrouter_vision(self, model_id: str, prompt: str, images_b64: List[str]) -> str:
        import requests
        content: List[Dict] = []
        for b64 in images_b64:
            content.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{b64}"},
            })
        content.append({"type": "text", "text": prompt})
        resp = requests.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {self._key('OPENROUTER_API_KEY')}",
                "HTTP-Referer": "https://github.com/serendipid",
                "X-Title": "Serendipid",
                "Content-Type": "application/json",
            },
            json={
                "model": model_id,
                "messages": [{"role": "user", "content": content}],
                "max_tokens": 4000,
                "temperature": 0.7,
                "route": "fallback",  # Nexlify uptime-optimizer: auto-fallback on provider failures
            },
            timeout=90,
        )
        if resp.status_code == 429:
            raise Exception(f"429 rate limit: {resp.text[:200]}")
        resp.raise_for_status()
        return resp.json()["choices"][0]["message"]["content"].strip()

    @staticmethod
    def _openai_chat_params(model_id: str, max_tokens: int = 4000) -> Dict:
        """
        Build the token-limit/temperature portion of an OpenAI chat-completions
        request body, accounting for the stricter API surface of GPT-5 and later:
        those models reject the legacy 'max_tokens' param (need
        'max_completion_tokens' instead) and reject any non-default
        'temperature' value. GPT-4.1 and earlier accept 'max_completion_tokens'
        too, so it's used unconditionally; 'temperature' is only sent for
        pre-GPT-5 models.
        """
        params: Dict[str, Any] = {"max_completion_tokens": max_tokens}
        if model_id.startswith(("gpt-3", "gpt-4")):
            params["temperature"] = 0.7
        return params

    def _openai_text(self, model_id: str, prompt: str, api_key: Optional[str] = None,
                      max_tokens: int = 4000, timeout: int = 60, usage: Optional[Dict] = None) -> str:
        """`usage`, if given, is filled with the token counts of the answer."""
        import requests
        resp = requests.post(
            "https://api.openai.com/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {api_key or self._key('OPENAI_API_KEY')}",
                "Content-Type": "application/json",
            },
            json={
                "model": model_id,
                "messages": [{"role": "user", "content": prompt}],
                **self._openai_chat_params(model_id, max_tokens),
            },
            timeout=timeout,
        )
        if resp.status_code == 429:
            raise Exception(f"429 rate limit: {resp.text[:200]}")
        resp.raise_for_status()
        answer = resp.json()
        if usage is not None:
            usage.update(answer.get("usage") or {})
        return answer["choices"][0]["message"]["content"].strip()

    def _openai_vision(self, model_id: str, prompt: str, images_b64: List[str]) -> str:
        import requests
        content: List[Dict] = []
        for b64 in images_b64:
            content.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{b64}"},
            })
        content.append({"type": "text", "text": prompt})
        resp = requests.post(
            "https://api.openai.com/v1/chat/completions",
            headers={
                "Authorization": f"Bearer {self._key('OPENAI_API_KEY')}",
                "Content-Type": "application/json",
            },
            json={
                "model": model_id,
                "messages": [{"role": "user", "content": content}],
                **self._openai_chat_params(model_id),
            },
            timeout=90,
        )
        if resp.status_code == 429:
            raise Exception(f"429 rate limit: {resp.text[:200]}")
        resp.raise_for_status()
        return resp.json()["choices"][0]["message"]["content"].strip()

    def _anthropic_messages(self, model_id: str, content: Any, timeout: int) -> str:
        import requests
        resp = requests.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": self._key("ANTHROPIC_API_KEY"),
                "anthropic-version": ANTHROPIC_API_VERSION,
                "Content-Type": "application/json",
            },
            json={
                "model": model_id,
                "max_tokens": 4000,
                "messages": [{"role": "user", "content": content}],
            },
            timeout=timeout,
        )
        if resp.status_code == 429:
            raise Exception(f"429 rate limit: {resp.text[:200]}")
        resp.raise_for_status()
        blocks = resp.json().get("content", [])
        return "".join(b.get("text", "") for b in blocks if b.get("type") == "text").strip()

    def _anthropic_text(self, model_id: str, prompt: str) -> str:
        return self._anthropic_messages(model_id, prompt, timeout=60)

    def _anthropic_vision(self, model_id: str, prompt: str, images_b64: List[str]) -> str:
        content: List[Dict] = [
            {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": b64}}
            for b64 in images_b64
        ]
        content.append({"type": "text", "text": prompt})
        return self._anthropic_messages(model_id, content, timeout=90)

    def _ollama_text(self, model_id: str, prompt: str) -> str:
        import ollama
        r = ollama.generate(
            model=model_id,
            prompt=prompt,
            options={"temperature": 0.7, "num_predict": 4000},
        )
        return r.get("response", "").strip()

    def _ollama_vision(self, model_id: str, prompt: str, images_b64: List[str]) -> str:
        import ollama
        r = ollama.generate(
            model=model_id,
            prompt=prompt,
            images=images_b64,
            options={"temperature": 0.7, "num_predict": 4000},
        )
        return r.get("response", "").strip()
