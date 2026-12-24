"""Optional intent classification. Only the store may produce measurement answers."""
import asyncio
import os
import re
import time
from collections import deque
import httpx
from pydantic import BaseModel, Field


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=280)


class Budget:
    """Sliding window, called from the single ASGI event loop."""
    def __init__(self, count, seconds=60):
        self.count, self.seconds = count, seconds
        self.calls = deque()

    def take(self):
        now = time.monotonic()
        while self.calls and self.calls[0] <= now - self.seconds:
            self.calls.popleft()
        if len(self.calls) >= self.count:
            return False
        self.calls.append(now)
        return True


provider_budget = Budget(20)
provider_daily = Budget(300, 86400)
routes = {
    "PEAK": ("peak pressure", "अधिकतम दबाव"),
    "LIMIT": ("closest limit", "सीमा"),
    "ALERTS": ("shift alerts", "अलर्ट"),
}


async def answer(store, question):
    result = await asyncio.to_thread(store.copilot, question)
    key = os.getenv("GEMINI_API_KEY", "").strip()
    model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    fallback = {**result, "provider": "local"}
    if result["start"] is not None or not key or not re.fullmatch(r"[a-zA-Z0-9._-]+", model):
        return fallback
    if not provider_budget.take() or not provider_daily.take():
        return fallback
    payload = {
        "systemInstruction": {"parts": [{"text": (
            "Classify the question. Output exactly PEAK for maximum pressure over ten minutes, "
            "LIMIT for nearest critical limit, ALERTS for alerts over eight hours, "
            "or UNKNOWN for other questions or incompatible time periods."
        )}]},
        "contents": [{"role": "user", "parts": [{"text": question}]}],
        "generationConfig": {"temperature": 0, "maxOutputTokens": 256},
    }
    try:
        async with asyncio.timeout(6), httpx.AsyncClient(timeout=5, trust_env=False) as client:
            response = await client.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                headers={"x-goog-api-key": key}, json=payload)
            response.raise_for_status()
            candidate = response.json()["candidates"][0]
            if candidate.get("finishReason") != "STOP":
                return fallback
            intent = candidate["content"]["parts"][0]["text"].strip()
            hindi = any("\u0900" <= c <= "\u097f" for c in question)
            query = routes[intent][int(hindi)]
    except (TimeoutError, httpx.HTTPError, ValueError, KeyError, IndexError, TypeError, AttributeError):
        return fallback
    data = await asyncio.to_thread(store.copilot, query)
    return {**data, "provider": "gemini", "intent": intent}
