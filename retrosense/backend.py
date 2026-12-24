import asyncio
import logging
import os
import threading
from pathlib import Path

import httpx
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from .copilot import answer, Budget, Question
from .models import GaugeConfig, Reading
from .store import Store

load_dotenv()
# Telegram contains a credential in its request path. Keep HTTP client logs quiet.
logging.getLogger("httpx").setLevel(logging.WARNING)
app = FastAPI(title="RetroSense monitoring")
store = Store(os.getenv("RETROSENSE_DB", "data/monitoring.sqlite3"))


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/snapshot")
def snapshot():
    return store.snapshot()


@app.post("/api/gauges")
def register(cal: GaugeConfig):
    try:
        store.register(cal)
    except ValueError as exc:
        raise HTTPException(409, str(exc))
    return {"ok": True}


def telegram_deliver(event):
    try:
        token = os.environ["TELEGRAM_BOT_TOKEN"]
        response = httpx.post(f"https://api.telegram.org/bot{token}/sendMessage", json={
            "chat_id": os.environ["TELEGRAM_CHAT_ID"],
            "text": f"RetroSense {event['level'].upper()} — {event['name']}: {event['value']:.2f} {event['unit']}"
        }, timeout=10)
        response.raise_for_status()
        status = "delivered" if response.json().get("ok") else "failed"
    except Exception:
        status = "failed"
    store.delivery(event["id"], status)


@app.post("/api/readings")
def ingest(reading: Reading):
    try:
        event = store.ingest(reading)
    except KeyError:
        raise HTTPException(404, "Unknown gauge")
    if event and event["delivery"] == "pending":
        threading.Thread(target=telegram_deliver, args=(event,), daemon=True).start()
    return {"ok": True, "alert": event}


@app.post("/api/demo/reset")
def reset():
    store.reset_demo()
    return {"ok": True}


questions = Budget(20)


@app.post("/api/copilot")
async def copilot(question: Question):
    if not questions.take():
        raise HTTPException(429, "Try again in a minute")
    return await answer(store, question.question)


@app.websocket("/ws")
async def websocket(socket: WebSocket):
    await socket.accept()
    try:
        while True:
            await socket.send_json(await asyncio.to_thread(store.snapshot))
            await asyncio.sleep(.5)
    except (WebSocketDisconnect, RuntimeError, OSError):
        pass


static = Path("dashboard/dist")
if static.is_dir():
    app.mount("/", StaticFiles(directory=static, html=True), name="dashboard")
