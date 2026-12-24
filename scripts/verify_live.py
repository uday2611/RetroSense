"""Exercise the running demo through the same HTTP and WebSocket routes as the dashboard."""
import asyncio
import os
import secrets
import json
import time
from pathlib import Path
import httpx
import numpy as np
from websockets.asyncio.client import connect

HOSTED = os.getenv("HOSTED_API")
BACKEND = HOSTED or "http://127.0.0.1:8000"
EDGE = HOSTED or "http://127.0.0.1:8765"
WS = BACKEND.replace("http", "ws", 1) + "/ws"
origin = os.environ["HOSTED_UI"] if HOSTED else None
session = secrets.token_hex(16)
headers = {"Origin": origin, "X-Session":session} if HOSTED else {}
options = {"origin":origin, "subprotocols":[session]} if HOSTED else {}


async def main():
    Path("data").mkdir(exist_ok=True)
    with httpx.Client(timeout=15, headers=headers) as client:
        if HOSTED:
            assert client.get(BACKEND+"/api/health", timeout=90).json()["status"]=="ok"
            assert client.get(BACKEND+"/api/snapshot").headers["access-control-allow-origin"] == origin
        reset=client.post(f"{EDGE}/edge/reset",json={})
        reset.raise_for_status()
        started=reset.json()["started_at"]
        status=client.get(f"{EDGE}/edge/status").json()
        assert status["mode"]=="synthetic"
        seen=set()
        delays=[]
        alert_delays={}
        degraded=False
        recovered=False
        independent=False
        warning_events=[]
        reconnected=False
        # Disconnect and recreate the same dashboard feed during the ramp.
        for interval in (6,32):
            end=time.time()+interval
            async with connect(WS, **options) as ws:
                while time.time()<end:
                    msg=json.loads(await asyncio.wait_for(ws.recv(),5))
                    now=time.time()
                    pressure=next((g for g in msg["gauges"] if g["id"]=="demo-pressure"),None)
                    temp=next((g for g in msg["gauges"] if g["id"]=="demo-temperature"),None)
                    if pressure is None:
                        continue
                    latest=pressure["latest"]
                    if latest and latest["event_id"] not in seen:
                        seen.add(latest["event_id"])
                        delays.append(now-latest["captured_at"])
                    if pressure["status"]=="unreadable":
                        degraded=True
                        independent=independent or bool(temp and temp["status"]=="fresh")
                        assert pressure["last_valid"] is not None
                        assert pressure["history"][-1]["value"] is None
                    if degraded and pressure["status"]=="fresh":
                        recovered=True
                    for e in msg["events"]:
                        if e["gauge_id"]!="demo-pressure" or e["level"] not in ("warning","critical") or e["previous_level"]=="critical":
                            continue
                        if e["id"] not in warning_events:
                            warning_events.append(e["id"])
                            crossing=15*((7 if e["level"]=="warning" else 8.5)-3)/6.4
                            alert_delays[e["level"]]=round(now-started-crossing,3)
                    if interval==32 and pressure["history"]:
                        reconnected=True
            if interval==6:
                await asyncio.sleep(1)
                assert client.get(f"{BACKEND}/api/snapshot").json()["gauges"]
        assert len(warning_events)==2, warning_events
        assert degraded and recovered and independent and reconnected
        copilot=client.post(f"{BACKEND}/api/copilot",json={"question":"What was the peak pressure in the last 10 minutes?"}).json()
        snapshot=client.get(f"{BACKEND}/api/snapshot").json()
        pressure=next(g for g in snapshot["gauges"] if g["id"]=="demo-pressure")
        independently_checked=max(s["value"] for s in pressure["history"] if s["value"] is not None)
        assert copilot["evidence"][0]["value"]==independently_checked
        result=dict(websocket_observations=len(delays),frame_to_dashboard_feed_p95_seconds=round(float(np.percentile(delays,95)),3),
            frame_to_dashboard_feed_max_seconds=round(max(delays),3),threshold_to_in_app_feed_seconds=alert_delays,
            verified=["threshold transitions","rejected frame history gap","independent second gauge","recovery","reconnect and HTTP snapshot","demo reset","copilot peak vs history"])
        Path("data/hosted-live.json" if HOSTED else "data/live-verification.json").write_text(json.dumps(result,indent=2),encoding="utf-8")
        print(json.dumps(result,indent=2))


if __name__=="__main__":
    asyncio.run(main())
