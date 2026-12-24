"""Single-worker public demo. No server-side camera, file or telemetry controls."""
import asyncio
import os
import re
import time
from pathlib import Path
from contextlib import asynccontextmanager, suppress
from urllib.parse import urlsplit

import cv2
import numpy as np
from fastapi import Depends, FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict

from .copilot import Budget, Question, answer
from .edge import Edge, Source, describe
from .models import Calibration, Mode
from .store import Store
from .synthetic import defaults, render


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Mode


class Session:
    def __init__(self):
        self.reader = Edge(ephemeral=True)
        self.stores = {mode: Store(":memory:", notifications=False) for mode in ("synthetic", "camera", "video")}
        self.store = self.stores["synthetic"]
        self.seen = self.pruned = time.monotonic()
        self.last_frame = self.next_tick = 0
        self.requests, self.frames, self.questions = Budget(180, 10), Budget(60, 10), Budget(10)
        self.socket = False
        self.config = {}

    def publish(self, frame):
        r = self.reader
        now = time.monotonic()
        r.fps = 1 / max(.001, now-self.last_frame) if self.last_frame else 0
        self.last_frame = now
        r.frame, r.online, r.error = frame, True, ""
        for cal, reading in r.process(frame, time.time(), r.mode):
            if self.config.get(cal.id) != cal:
                self.store.register(cal)
                self.config[cal.id] = cal
            self.store.ingest(reading)

    def tick(self):
        r = self.reader
        now = time.monotonic()
        with r.lock:
            if now-self.pruned >= 30:
                for store in self.stores.values():
                    with store.lock, store.db as db:
                        db.execute("DELETE FROM readings WHERE captured_at < ?", (time.time()-630,))
                        db.execute("DELETE FROM events WHERE captured_at < ?", (time.time()-28800,))
                self.pruned = now
            if r.paused:
                return
            if r.mode == "synthetic" and now >= self.next_tick:
                self.next_tick = now+.24
                self.publish(render(now-r.started))
            elif r.mode != "synthetic" and now-self.last_frame > 4:
                r.online, r.frame, r.fps = False, None, 0

    def switch(self, mode):
        with self.reader.lock:
            # Browser inputs never reach the desktop file or URL capture code.
            self.reader.source(Source(mode="synthetic"))
            self.store = self.stores[mode]
            self.config.clear()
            self.reader.mode = mode
            self.reader.demo_input = mode == "synthetic"
            self.reader.online = False
            self.reader.fps = self.last_frame = self.next_tick = 0
            self.tick()


def origins():
    values = [v.strip() for v in os.getenv("ALLOWED_ORIGINS", "").split(",") if v.strip()]
    render_origin = os.getenv("RENDER_EXTERNAL_URL")
    if render_origin and render_origin not in values:
        values.append(render_origin)
    for value in values:
        url = urlsplit(value)
        local = os.getenv("ALLOW_LOCAL_HTTP") == "1" and url.hostname in ("localhost", "127.0.0.1")
        if (not url.hostname or url.username or "*" in value or value != f"{url.scheme}://{url.netloc}"
                or url.scheme not in (("http", "https") if local else ("https",))):
            raise RuntimeError("Use exact HTTPS origins without paths in ALLOWED_ORIGINS")
    if not values:
        raise RuntimeError("ALLOWED_ORIGINS is required")
    return values


sessions = {}
creation = Budget(30)
traffic = Budget(240, 1)
capacity = int(os.getenv("MAX_SESSIONS", "6"))
token_pattern = re.compile(r"[a-f0-9]{32}")


async def maintain():
    while True:
        app.state.heartbeat = time.monotonic()
        for key, session in list(sessions.items()):
            age = time.monotonic()-session.seen
            if age > 90 and not session.socket:
                del sessions[key]
            elif age < 10:
                await asyncio.to_thread(session.tick)
        await asyncio.sleep(.05)


@asynccontextmanager
async def lifespan(app):
    cv2.setNumThreads(1)
    app.state.heartbeat = time.monotonic()
    app.state.worker = asyncio.create_task(maintain())
    try:
        yield
    finally:
        app.state.worker.cancel()
        with suppress(asyncio.CancelledError):
            await app.state.worker
        sessions.clear()


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
allowed = origins()


@app.middleware("http")
async def limits(request: Request, call_next):
    if request.url.path != "/api/health" and not traffic.take():
        return JSONResponse({"detail": "Busy. Retry shortly."}, 429)
    if request.method == "POST":
        size = 640*480 if request.url.path == "/edge/frame" else 8192
        length = request.headers.get("content-length", "")
        if not length.isdecimal() or len(length) > 8 or int(length) > size or "transfer-encoding" in request.headers:
            return JSONResponse({"detail": "Invalid upload size"}, 413)
    try:
        async with asyncio.timeout(12):
            response = await call_next(request)
    except TimeoutError:
        return JSONResponse({"detail": "Request timed out"}, 504)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(self), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; connect-src 'self' wss: ws:; "
        "img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
        "object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
    )
    return response


app.add_middleware(CORSMiddleware, allow_origins=allowed, allow_methods=["GET", "POST"],
                   allow_headers=["Content-Type", "X-Session"], max_age=600)


async def current(request: Request):
    key = request.headers.get("x-session", "")
    origin = request.headers.get("origin")
    # Same-origin browser GET requests normally omit Origin.
    if (origin not in allowed and not (origin is None and request.method == "GET")) or not token_pattern.fullmatch(key):
        raise HTTPException(403, "Invalid origin or session")
    if key not in sessions:
        if len(sessions) >= capacity or not creation.take():
            raise HTTPException(503, "Demo capacity reached. Retry in a minute.")
        sessions[key] = Session()
    s = sessions[key]
    if not s.requests.take():
        raise HTTPException(429, "Session rate limit reached")
    s.seen = time.monotonic()
    return s


@app.get("/api/health")
async def health():
    if app.state.worker.done() or time.monotonic()-app.state.heartbeat > 15:
        raise HTTPException(503, "Frame processor stopped")
    return {"status": "ok"}


@app.get("/api/snapshot")
def snapshot(s=Depends(current)):
    s.tick()
    return s.store.snapshot()


@app.get("/edge/status")
def status(s=Depends(current)):
    s.tick()
    return describe(s.reader)


@app.get("/edge/preview")
def preview(overlay: bool = False, s=Depends(current)):
    jpeg = s.reader.jpeg(overlay)
    if not jpeg:
        raise HTTPException(503, "Waiting for input")
    return Response(jpeg, media_type="image/jpeg")


@app.post("/edge/source")
def source(body: Input, s=Depends(current)):
    s.switch(body.mode)
    return {"ok": True, "started_at": s.reader.started_at}


@app.post("/edge/frame")
async def frame(request: Request, s=Depends(current)):
    if not s.frames.take():
        raise HTTPException(429, "Slow down frame uploads")
    raw = await request.body()
    if len(raw) != 640*480 or request.headers.get("content-type") != "application/octet-stream":
        raise HTTPException(400, "Expected a 640 by 480 grayscale frame")

    def process():
        with s.reader.lock:
            if s.reader.mode == "synthetic" or s.reader.paused:
                raise HTTPException(409, "Browser capture inactive")
            s.publish(cv2.cvtColor(np.frombuffer(raw, np.uint8).reshape(480, 640), cv2.COLOR_GRAY2BGR))
    await asyncio.to_thread(process)
    return {"ok": True}


@app.post("/edge/pause")
def pause(s=Depends(current)):
    with s.reader.lock:
        s.reader.paused = not s.reader.paused
        return {"paused": s.reader.paused}


@app.post("/edge/reset")
def reset(s=Depends(current)):
    with s.reader.lock:
        s.stores["synthetic"].reset_demo()
        s.config.clear()
        s.reader.calibrations = {k: c for k, c in s.reader.calibrations.items() if not c.demo}
        s.reader.calibrations.update({c.id: c for c in defaults()})
        s.switch("synthetic")
        return {"ok": True, "started_at": s.reader.started_at}


@app.post("/edge/calibration")
def calibration(body: Calibration, save: bool = False, s=Depends(current)):
    with s.reader.lock:
        if save and len(s.reader.calibrations) >= 6 and body.id not in s.reader.calibrations:
            raise HTTPException(409, "Six gauges per session")
        try:
            return s.reader.calibrate(body, save)
        except ValueError as exc:
            raise HTTPException(400, str(exc))


@app.post("/api/copilot")
async def copilot(body: Question, s=Depends(current)):
    if not s.questions.take():
        raise HTTPException(429, "Try again in a minute")
    return await answer(s.store, body.question)


@app.websocket("/ws")
async def live(socket: WebSocket):
    key = socket.headers.get("sec-websocket-protocol", "")
    s = sessions.get(key)
    if socket.headers.get("origin") not in allowed or not s or s.socket:
        await socket.close(code=1008)
        return
    s.socket = True
    try:
        await socket.accept(subprotocol=key)
        while True:
            s.seen = time.monotonic()
            async with asyncio.timeout(8):
                await socket.send_json(await asyncio.to_thread(s.store.snapshot))
            await asyncio.sleep(.5)
    except (WebSocketDisconnect, TimeoutError, RuntimeError, OSError):
        pass
    finally:
        s.socket = False


static = Path("hosted-dashboard")
if static.is_dir():
    app.mount("/", StaticFiles(directory=static, html=True), name="dashboard")
