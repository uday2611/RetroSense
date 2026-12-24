"""Local-only camera capture, calibration, and reading transport."""
import json
import os
import threading
import time
import uuid
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path

# Native capture diagnostics can include camera URLs. Keep those logs disabled.
os.environ.setdefault("OPENCV_LOG_LEVEL", "SILENT")
os.environ.setdefault("OPENCV_FFMPEG_LOGLEVEL", "-8")
import cv2
import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field
from dotenv import load_dotenv

from .models import Calibration, GaugeConfig, Mode, Reading
from .synthetic import defaults, render
from .vision import NeedleDetector

load_dotenv()
BACKEND = os.getenv("RETROSENSE_BACKEND", "http://127.0.0.1:8000")


class Source(BaseModel):
    mode: Mode
    location: str = Field(default="0", max_length=2048)


class Edge:
    def __init__(self, *, ephemeral=False):
        self.path = Path(os.getenv("RETROSENSE_CALIBRATIONS", "data/calibrations.json"))
        self.lock = threading.RLock()
        self.transport_lock = threading.RLock()
        self.stop = threading.Event()
        self.pending = deque(maxlen=600)
        self.calibrations = {cal.id: cal for cal in defaults()}
        self.ephemeral = ephemeral
        if not ephemeral and self.path.exists():
            self.calibrations.update({cal.id: cal for cal in map(Calibration.model_validate, json.loads(self.path.read_text(encoding="utf-8")))})
        self.mode = "synthetic"
        self.demo_input = True
        self.location = "0"
        self.generation = 0
        self.started = time.monotonic()
        self.started_at = time.time()
        self.frame = None
        self.detections = {}
        self.detectors = {}
        self.error = ""
        self.paused = False
        self.online = False
        self.fps = 0.
        self.overlay = False

    def save(self):
        if self.ephemeral:
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp = self.path.with_suffix(".tmp")
        temp.write_text(json.dumps([c.model_dump() for c in self.calibrations.values()], ensure_ascii=False, indent=2), encoding="utf-8")
        temp.replace(self.path)

    def active(self):
        return [c for c in self.calibrations.values() if c.demo == self.demo_input]

    def source(self, source):
        if source.mode == "video" and not Path(source.location).is_file():
            raise ValueError("Video file does not exist on the edge device.")
        if source.mode == "camera" and not (source.location.isdecimal() or source.location.startswith(("http://", "https://", "rtsp://"))):
            raise ValueError("Enter a webcam index, MJPEG URL, or RTSP URL.")
        with self.lock:
            self.mode, self.location = source.mode, source.location
            self.demo_input = source.mode == "synthetic" or (
                source.mode == "video" and Path(source.location).resolve() == Path("fixtures/synthetic.avi").resolve()
            )
            self.generation += 1
            self.started = time.monotonic()
            self.started_at = time.time()
            self.detectors.clear()
            self.detections.clear()
            self.frame = None
            self.error = ""
            self.paused = False

    def run(self):
        capture = None
        generation = None
        last_publish = 0.
        frames = 0
        fps_start = time.monotonic()
        try:
            while not self.stop.is_set():
                start = time.monotonic()
                with self.lock:
                    mode, location, current = self.mode, self.location, self.generation
                    paused = self.paused
                    elapsed = start-self.started
                if current != generation:
                    if capture is not None:
                        capture.release()
                    capture = None
                    generation = current
                frame = None
                error = ""
                if paused:
                    self.stop.wait(.1)
                    continue
                if mode == "synthetic":
                    frame = render(elapsed)
                else:
                    if capture is None or not capture.isOpened():
                        if capture is not None:
                            capture.release()
                        if mode == "camera" and "://" in location:
                            capture = cv2.VideoCapture(location, cv2.CAP_FFMPEG, [
                                cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 3000,
                                cv2.CAP_PROP_READ_TIMEOUT_MSEC, 2000,
                            ])
                        else:
                            capture = cv2.VideoCapture(int(location) if location.isdecimal() and mode == "camera" else location)
                    ok, frame = capture.read()
                    if not ok and mode == "video" and capture.isOpened():
                        capture.set(cv2.CAP_PROP_POS_FRAMES, 0)
                        ok, frame = capture.read()
                    if not ok:
                        frame, error = None, "Camera or video unavailable"
                captured_at = time.time()
                with self.lock:
                    if generation != self.generation:
                        continue
                    self.frame, self.error, self.online = frame, error, frame is not None
                    if frame is not None:
                        frames += 1
                    if start-fps_start >= 1:
                        self.fps = frames/(start-fps_start)
                        frames, fps_start = 0, start
                    publish = start-last_publish >= .25
                    self.pending.extend(self.process(frame, captured_at, mode, error, publish))
                    if publish:
                        last_publish = start
                interval = .05
                if mode == "video" and capture is not None and frame is not None:
                    video_fps = capture.get(cv2.CAP_PROP_FPS)
                    if video_fps > 0:
                        interval = 1/video_fps
                self.stop.wait(max(.005, (interval if frame is not None else 1)- (time.monotonic()-start)))
        finally:
            if capture is not None:
                capture.release()

    def process(self, frame, captured_at, mode, error="", publish=True):
        for cal in self.active():
            if frame is not None:
                detector = self.detectors.setdefault(cal.id, NeedleDetector())
                detection = detector.read(frame, cal, captured_at)
                self.detections[cal.id] = detection
                status = "fresh" if detection.value is not None else "unreadable"
                value, quality, reason = detection.value, detection.quality, detection.reason
            else:
                status, value, quality, reason = "offline", None, 0., error
            if publish:
                reading = Reading(event_id=uuid.uuid4().hex, gauge_id=cal.id, captured_at=captured_at,
                    source=mode, status=status, value=value, quality=quality, reason=reason, processed_fps=self.fps)
                yield cal, reading

    def transport(self):
        registered = {}
        with httpx.Client(base_url=BACKEND, timeout=1.5) as client:
            while not self.stop.is_set():
                with self.transport_lock:
                    with self.lock:
                        item = self.pending[0] if self.pending else None
                    if item:
                        cal, reading = item
                        config = cal.model_dump(include=set(GaugeConfig.model_fields))
                        identity = json.dumps(config, sort_keys=True)
                        try:
                            if registered.get(cal.id) != identity:
                                client.post("/api/gauges", json=config).raise_for_status()
                                registered[cal.id] = identity
                            response = client.post("/api/readings", json=reading.model_dump())
                            if response.status_code == 404:
                                registered.pop(cal.id, None)
                                continue
                            response.raise_for_status()
                            with self.lock:
                                if self.pending and self.pending[0] == item:
                                    self.pending.popleft()
                        except httpx.HTTPError:
                            registered.clear()
                self.stop.wait(.025 if item else .075)

    def reset(self):
        with self.transport_lock, self.lock:
            # Stop all pending demo messages before deleting their data.
            httpx.post(f"{BACKEND}/api/demo/reset", timeout=3).raise_for_status()
            self.pending = deque((item for item in self.pending if not item[0].demo), maxlen=600)
            self.calibrations = {key: cal for key, cal in self.calibrations.items() if not cal.demo}
            self.calibrations.update({cal.id: cal for cal in defaults()})
            self.save()
            self.source(Source(mode="synthetic"))

    def calibrate(self, cal, save):
        with self.lock:
            if self.frame is None:
                raise ValueError("Start an input and wait for a preview.")
            height, width = self.frame.shape[:2]
            cal.geometry(width, height)
            cal = cal.model_copy(update={"demo": self.demo_input})
            detection = NeedleDetector().read(self.frame, cal, time.time(), smooth=False)
            if save:
                existing = self.calibrations.get(cal.id)
                if existing and existing.demo != cal.demo:
                    raise ValueError("Use a new gauge ID for this input mode.")
                self.calibrations[cal.id] = cal
                self.detectors.pop(cal.id, None)
                self.pending = deque((item for item in self.pending if item[0].id != cal.id), maxlen=600)
                self.save()
            return {"calibration": cal.model_dump(), "reading": detection.__dict__}

    def jpeg(self, overlay):
        with self.lock:
            if self.frame is None:
                return None
            frame = self.frame.copy()
            if overlay:
                height, width = frame.shape[:2]
                for cal in self.active():
                    try:
                        (cx, cy), start, sweep, radius = cal.geometry(width, height)
                    except ValueError:
                        continue
                    center = (round(cx), round(cy))
                    lo = start if cal.clockwise else start-sweep
                    cv2.ellipse(frame, center, (round(radius), round(radius)), 0, lo, lo+sweep, (30, 200, 170), 3)
                    detection = self.detections.get(cal.id)
                    if detection and detection.angle is not None:
                        import math
                        a = math.radians(detection.angle)
                        point = (round(cx+radius*.8*math.cos(a)), round(cy+radius*.8*math.sin(a)))
                        cv2.line(frame, center, point, (40, 220, 50) if detection.value is not None else (20, 80, 220), 2)
        success, jpeg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 78])
        return jpeg.tobytes() if success else None


edge = Edge(ephemeral=os.getenv("RETROSENSE_HOSTED") == "1")


@asynccontextmanager
async def lifespan(app):
    edge.stop.clear()
    workers = [threading.Thread(target=target, daemon=True) for target in (edge.run, edge.transport)]
    for worker in workers:
        worker.start()
    yield
    edge.stop.set()
    for worker in workers:
        worker.join(timeout=2)


app = FastAPI(title="RetroSense edge", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=[
    "http://127.0.0.1:8000", "http://localhost:8000", "http://127.0.0.1:5173", "http://localhost:5173",
], allow_methods=["GET", "POST"], allow_headers=["Content-Type"])


@app.get("/edge/status")
def status():
    return describe(edge)


def describe(edge):
    with edge.lock:
        shape = edge.frame.shape if edge.frame is not None else None
        return dict(mode=edge.mode, demo_input=edge.demo_input, online=edge.online, paused=edge.paused, error=edge.error,
                    width=shape[1] if shape else 960, height=shape[0] if shape else 480,
                    fps=edge.fps, started_at=edge.started_at, calibrations=[c.model_dump() for c in edge.active()])


@app.get("/edge/preview")
def preview(overlay: bool = False):
    jpeg = edge.jpeg(overlay)
    if jpeg is None:
        raise HTTPException(503, "Preview unavailable")
    return Response(jpeg, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.post("/edge/source")
def source(body: Source):
    try:
        edge.source(body)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    return {"ok": True, "started_at": edge.started_at}


@app.post("/edge/pause")
def pause():
    with edge.lock:
        edge.paused = not edge.paused
    return {"paused": edge.paused}


@app.post("/edge/reset")
def reset():
    try:
        edge.reset()
    except httpx.HTTPError:
        raise HTTPException(503, "Monitoring backend is unavailable.")
    return {"ok": True, "started_at": edge.started_at}


@app.post("/edge/calibration")
def calibration(body: Calibration, save: bool = False):
    try:
        return edge.calibrate(body, save)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
