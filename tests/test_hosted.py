import asyncio
import importlib

import cv2
import httpx
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from retrosense.copilot import answer
from retrosense.synthetic import defaults, render
from retrosense.store import Store

origin = "https://frontend.example"
headers = {"Origin": origin, "X-Session": "a"*32}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", origin)
    monkeypatch.setenv("RETROSENSE_HOSTED", "1")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    hosted = importlib.import_module("retrosense.hosted")
    with TestClient(hosted.app, headers=headers) as c:
        yield c


def test_origin_and_isolation(client):
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/snapshot", headers={"Origin":"https://other.example"}).status_code == 403
    assert client.get("/api/snapshot", headers={"X-Session":"bad"}).status_code == 403
    assert client.post("/api/readings", json={}).status_code == 404
    assert client.post("/edge/source", json={"mode":"camera", "location":"0"}).status_code == 422
    assert client.post("/edge/source", json={"mode":"video", "location":"clip.mp4"}).status_code == 422
    assert client.post("/api/copilot", json={"question":"a"*9000}).status_code == 413
    assert client.get("/edge/status").headers["access-control-allow-origin"] == origin
    assert client.post("/edge/pause", json={}).json()["paused"]
    assert not client.get("/edge/status",headers={"X-Session":"b"*32}).json()["paused"]
    assert client.post("/edge/reset", json={}).is_success
    assert client.get("/edge/preview?overlay=true").content.startswith(b"\xff\xd8")
    with client.websocket_connect("/ws", subprotocols=["a"*32], headers={"origin":origin}) as ws:
        assert len(ws.receive_json()["gauges"]) == 2
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws", subprotocols=["b"*32], headers={"origin":"https://other.example"}):
            pass


@pytest.mark.parametrize("mode", ["camera", "video"])
def test_browser_frame(client,mode):
    assert client.post("/edge/source", json={"mode":mode}).is_success
    gray = cv2.cvtColor(render(0)[:, :480],cv2.COLOR_BGR2GRAY)
    raw = cv2.copyMakeBorder(gray,0,0,80,80,cv2.BORDER_CONSTANT).tobytes()
    def upload(data):
        return client.post("/edge/frame",content=data,headers={"Content-Type":"application/octet-stream"})
    assert upload(b"short").status_code == 400
    assert upload(raw).is_success
    cal = defaults()[0].model_dump()
    cal.update(id="test-pressure", roi=[0,0,1,1])
    for k in ("center","minimum_tick","maximum_tick"):
        x,y=cal[k]
        cal[k]=[(x*960+80)/640,y]
    result = client.post("/edge/calibration?save=true",json=cal)
    assert result.json()["reading"]["value"] == pytest.approx(3,abs=.15)
    assert upload(raw).is_success
    gauges = client.get("/api/snapshot").json()["gauges"]
    assert len(gauges)==1 and gauges[0]["latest"]["source"] == mode
    assert client.post("/edge/reset",json={}).is_success
    assert upload(raw).status_code==409
    assert len(client.get("/api/snapshot").json()["gauges"])==2


def test_rate_limit(client):
    for _ in range(10):
        assert client.post("/api/copilot",json={"question":"peak pressure"}).json()["provider"]=="local"
    assert client.post("/api/copilot",json={"question":"peak pressure"}).status_code==429


@pytest.mark.parametrize("mode", ["timeout","invalid","quota","success"])
def test_provider(monkeypatch, mode):
    monkeypatch.setenv("GEMINI_API_KEY","test-only")
    async def post(self,url,headers,json):
        assert headers["x-goog-api-key"]=="test-only" and "test-only" not in url
        if mode=="timeout":
            raise httpx.ReadTimeout("upstream timeout")
        body = {"candidates":[{"finishReason":"STOP","content":{"parts":[{"text":"ALERTS"}]}}]}
        return httpx.Response(429 if mode=="quota" else 200,json={} if mode=="invalid" else body,
                              request=httpx.Request("POST",url))
    monkeypatch.setattr(httpx.AsyncClient,"post",post)
    result=asyncio.run(answer(Store(":memory:"),"Were there incidents?"))
    assert result["provider"]==("gemini" if mode=="success" else "local")
    assert "test-only" not in str(result)
