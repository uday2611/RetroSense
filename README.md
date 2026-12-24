# RetroSense

**Smartify the Physical World** · Team Nova (Uday Chahal, Kushagra Chauhan) · Hackathon prototype

## Submission links

| Item | Link |
|---|---|
| Live demo (hosted) | https://retrosense.onrender.com/ (free Render instance: allow about 50 s to wake after inactivity) |
| Demo video | To be added |
| Source code | https://github.com/uday2611/RetroSense |
| Setup instructions | [Windows](#windows-quick-start) · [Linux / macOS](#linux-and-macos-quick-start) · [Docker](#docker-hosted-edition) |

> **Simulation disclosure:** both demo gauges are generated (synthetic) analog dials processed by the real OpenCV pipeline. No physical hardware is required, and accuracy figures are measured on synthetic frames only.

RetroSense gives an existing analog dial a digital monitoring feed without replacing its instrument. A local camera sees the dial, an operator calibrates its region and scale, and CPU computer vision estimates the needle position. A live dashboard displays readings, quality, history, threshold transitions and simple trend analytics.

## Hosted demonstration

**[Open the live RetroSense demo](https://retrosense.onrender.com/).** The dashboard and API share one Render service. The free instance can take 50 seconds or more to wake after inactivity. See the [Render deployment guide](DEPLOYMENT.md#render-only-deployment) for setup.

See [deployment instructions](DEPLOYMENT.md) and [deployment audit](DEPLOYMENT-AUDIT.md) for the Vercel frontend and Render Docker backend. The public entry point is `retrosense.hosted:app`. The original local architecture and measurements below refer to desktop mode. Hosted sessions are temporary, process browser frames on the server and use an optional server-side Gemini classifier for questions outside the built-in patterns. A Gemini key is optional.

The monitoring engine, synthetic renderer, dashboard, calibration, local query rules, benchmarks and desktop tooling existed before the deployment work. This update adds isolated hosted sessions, browser frame transport, Gemini routing, packaging and deployment verification. The plant layout is illustrative. See [the short recording script](DEMO-SCRIPT.txt).

## Windows quick start

Install Python 3.12 and Node.js 20 or later. The initial setup downloads ordinary Python and npm packages. The core demo runs locally after installation, with no Docker, model weights, GPU, cloud account or API key.

From the repository root in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/setup.ps1
powershell -ExecutionPolicy Bypass -File scripts/start.ps1
```

If Python is available through an explicit executable path, pass it as `-Python "C:\path\to\python.exe"` to setup. The scripts use `npm.cmd` and the virtual environment's executable directly, so they do not require activating the environment or changing the machine's execution policy.

Open **http://127.0.0.1:8000**. The edge reader starts the synthetic input automatically. Use **Start input** to restart the selected source. **Reset demo** clears synthetic gauges, readings and events and reloads the two default demo calibrations. Real camera and video calibrations and their history are preserved. The pressure needle ramps across warning (7 bar) and critical (8.5 bar), holds, becomes blurred/blocked/ambiguous, recovers, then returns to normal. The temperature dial keeps moving independently. The 40-second sequence repeats.

Stop both local processes with Ctrl+C in the startup terminal. Logs are stored in the ignored `data/` directory. The dashboard is served by FastAPI, with the React production build already made by setup.

### Manual development startup

Use two PowerShell terminals in the repository root:

```powershell
.\.venv\Scripts\python.exe -m uvicorn retrosense.backend:app --host 127.0.0.1 --port 8000 --no-access-log
```

```powershell
.\.venv\Scripts\python.exe -m uvicorn retrosense.edge:app --host 127.0.0.1 --port 8765 --no-access-log
```

For frontend development, run `npm.cmd run dev` in `dashboard/` and open http://127.0.0.1:5173. Vite proxies monitoring API/WebSocket requests. The browser accesses the edge preview directly over loopback.

## Linux and macOS quick start

Requires Python 3.12+ and Node.js 20+.

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-lock.txt
cd dashboard && npm ci && npm run build && cd ..
mkdir -p data

# Terminal 1: monitoring backend + dashboard
.venv/bin/python -m uvicorn retrosense.backend:app --host 127.0.0.1 --port 8000 --no-access-log

# Terminal 2: edge reader (camera / video / synthetic input)
.venv/bin/python -m uvicorn retrosense.edge:app --host 127.0.0.1 --port 8765 --no-access-log
```

Open http://127.0.0.1:8000. Run the tests with `.venv/bin/python -m pytest -q`.

## Docker (hosted edition)

This is the same image that runs on Render.

```bash
docker build -t retrosense .
docker run --rm -p 10000:10000 -e ALLOW_LOCAL_HTTP=1 -e ALLOWED_ORIGINS=http://127.0.0.1:10000 retrosense
```

Open http://127.0.0.1:10000. `GET /api/health` should return `{"status":"ok"}`.

## Architecture

```mermaid
flowchart LR
    Camera["Webcam / video / synthetic frames"] --> Edge["Local edge process :8765"]
    Edge --> CV["OpenCV radial needle detector"]
    Cal["Local calibration JSON"] --> CV
    CV --> Quality["Scale mapping · quality gate"]
    Quality -->|"HTTP JSON telemetry"| Backend["FastAPI monitoring :8000"]
    Backend --> DB[("SQLite readings & events")]
    DB --> Backend
    Backend -->|"Snapshot + WebSocket"| UI["React dashboard"]
    Edge -->|"Local preview only"| UI
    Backend --> Copilot["Read-only analytics"]
    Backend -.-> Telegram["Optional Telegram delivery"]
```

The edge process owns camera capture, normalized ROI/tap coordinates, and debug preview. The backend accepts gauge configuration metadata (identity, units and limits) plus telemetry (reading ID, capture time, status, value, quality, reason and processed FPS). Frames, camera URLs and calibration geometry never travel through the monitoring backend. Both servers bind exclusively to loopback in the default setup.

The detector samples calibrated radial directions through the dial, estimates dark line contrast against adjacent pixels, and checks support across the line. It rejects weak, competing, out-of-arc and implausibly fast needle candidates. Laplacian sharpness and saturated samples contribute to frame rejection. Scale mapping uses the actual image dimensions, directed angular progress, and a linear engineering range. Each gauge has its own temporal history and smoothing. Quality is a heuristic score, with higher values representing stronger, less ambiguous radial evidence.

The backend persists idempotent reading IDs and stable alert IDs. Rejected observations carry a null reading, so the chart displays gaps. A known old value includes its age. The snapshot marks the gauge offline after ten seconds without telemetry and stale after four seconds. Unreadable frames have a reason immediately. WebSocket reconnection requests an HTTP snapshot and resumes updates.

Warning and critical transitions use configurable upper limits and hysteresis. Every severity change is recorded in the in-app timeline. The optional Telegram delivery cooldown suppresses repeat warning messages within the configured interval while allowing critical escalation. Delivery state is stored separately from the event itself.

## Input and calibration

| Input | Instructions |
|---|---|
| Synthetic demo | Select the synthetic input, start, and inspect the two preconfigured dials. Generated frames go through the OpenCV pipeline. |
| Prerecorded video | Generate the labeled sample below, select Prerecorded video, and enter its local path. The generated fixture uses the default demo calibrations. For your own local video, tap-calibrate additional gauges. |
| Live camera | Choose Live camera and enter webcam index `0` (or another index). |
| Optional phone stream | Enter a local MJPEG or RTSP stream URL in Live camera. Capture occurs on the edge. Phone stream compatibility depends on the camera and OpenCV backend. |

```powershell
.\.venv\Scripts\python.exe -m scripts.generate_fixture
```

This creates `fixtures/synthetic.avi` and a separate reference CSV. These are generated synthetic footage and labels. The CSV is used for evaluation only. The video mode reads the actual rendered video, while the synthetic demo renders the same deterministic sequence directly.

1. Start the input and select **Calibrate gauge**.
2. Tap opposing corners around the dial. Then tap the hub, the minimum tick, and the maximum tick.
3. Enter the gauge name, engineering minimum and maximum, unit, increasing direction, warning and critical limits, hysteresis, and delivery cooldown.
4. Review the displayed arc. Select **Test reading** and inspect the reading and quality reason.
5. Save the calibration. Select the gauge on the overview to inspect its time series.
6. Repeat for additional gauges. Saved calibrations can be reopened and retapped. Calibration coordinates and configuration are reloaded from `data/calibrations.json` on edge restart.

Use a reasonably straight-on view with a clearly visible dark needle and an evenly lit, light dial face. The prototype supports clockwise and counterclockwise analog scales, including wraparound at zero degrees. Perspective correction, nonlinear scales and digital OCR are outside the calibrated detector's scope.

## Copilot and analytics

The local copilot supports three query families in English and Hindi:

- What was the peak pressure in the last 10 minutes?
- Which gauge is closest to its limit?
- Which alerts fired this shift?
- पिछले 10 मिनट में अधिकतम दबाव कितना था?
- कौन सा गेज सीमा के सबसे करीब है?
- इस शिफ्ट में कौन से अलर्ट आए?

The shift window is a rolling eight hours. Peak pressure queries use accepted pressure observations, closest limit uses fresh readings normalized by full scale, and alerts use persisted warning and critical transitions. Results include evidence, timestamps, time range and counts. The copilot matches supported question families to fixed, read-only queries with bound parameters. It does not depend on an external model or generate SQL.

Trend intelligence fits a linear slope across recent valid observations in a 60-second window. It estimates time to critical only with at least six samples spanning three seconds, a fresh reading, and a sufficiently consistent rising trend. It reports when the estimate is unavailable. The anomaly indicator is a rolling median absolute deviation score with a small full-scale floor.

## Optional integration

Copy `.env.example` to `.env` and populate the Telegram placeholders locally. Restart the backend. If both Telegram variables are present, threshold events can send messages. The event timeline shows pending, delivered, failed, cooldown, or in-app status. Keep credentials in the ignored environment file. The core in-app alerts require no credentials.

MQTT/Mosquitto, TimescaleDB, YOLO11/ONNX pose estimation, OCR and hosted integrations are outside this local prototype. The default HTTP telemetry and SQLite implementation are sufficient for one local operator. Telegram delivery, external phone stream access and real hardware need their own setup and verification.

## Verification and benchmark

```powershell
.\.venv\Scripts\python.exe -m pytest -q
.\.venv\Scripts\python.exe -m scripts.benchmark
.\.venv\Scripts\python.exe -m scripts.benchmark --video --output data/video-benchmark.json
# With both servers running:
.\.venv\Scripts\python.exe -m scripts.verify_live
node scripts/verify_browser.mjs
```

The benchmark renders a deterministic labeled sequence and evaluates both gauge detectors independently. The video option evaluates the encoded fixture against its CSV reference labels. It reports sample counts, full-scale absolute error on accepted readings, rejection rates, degradation rejection, processing throughput and CPU hardware. The end-to-end verifier resets demo data, checks the HTTP snapshot and dashboard WebSocket feed, and observes the ramp, limit transitions, rejected frames, recovery, reconnection and copilot evidence. The browser verifier uses a separate headless Chromium test profile and checks the rendered dashboard, tap calibration and copilot. Set `CHROME_PATH` if Chromium is installed at a nonstandard path. Results are written under `data/`.

On the tested Intel Core i5-13450HX CPU, maximum accepted pressure error was 0.521% of full scale on rendered frames and 0.551% on decoded synthetic video. All 60 degraded pressure observations were rejected in each run. The live browser test measured 0.527 s p95 capture-to-dashboard DOM latency and visible warning/critical alert latencies of 0.398 s and 0.591 s. All 20 focused tests passed; the production dashboard build and browser acceptance test passed.

See [BENCHMARK.md](BENCHMARK.md) for complete sample counts, error distributions, processed FPS, measurement methods and pitch-target status. Real-footage accuracy, laptop GPU throughput, Telegram delivery and physical calibration time require additional measurement.

## Demo and submission

See [DEMO.md](DEMO.md) for the short judge-facing script. Demo inputs are prominently labeled. The synthetic dials, degraded frames, source code, and application interface were created for this prototype. Generated analog dial images are intentionally simulated. The optional prerecorded fixture is also generated and has a separate independently known reference CSV.

This is a tabletop monitoring prototype. It is designed for observation and informational alerts. Use a safe, manually operated demonstration gauge or printed dial and pointer; keep machine control and safety interlocks outside the prototype.

## Disclosure and contributions

**Previously developed components:** none declared. The source code, synthetic dial renderer, dashboard, calibration flow, copilot rules, tests, benchmarks and deployment files were created for this prototype.

**Third-party:** open-source libraries only, listed with licences under *Attribution and licenses*. No pretrained models, datasets, commercial assets or third-party footage are bundled.

**Changes from the Round 1 pitch:** the pitch proposed YOLO11 keypoints, MQTT and TimescaleDB. The prototype instead uses a calibrated classical OpenCV radial-needle detector (no training data, CPU-only), HTTP telemetry and SQLite, which are sufficient for a single-site prototype. YOLO-based reading, MQTT and a time-series database remain the scale-up path.

**Team Nova:**

| Member | Role |
|---|---|
| Uday Chahal | Prototype implementation: vision pipeline, backend, dashboard, tests, benchmarks and deployment |
| Kushagra Chauhan | Concept and Round 1 pitch deck, documentation, setup guides and submission checks |

## Attribution and licenses

Original RetroSense code and synthetic assets are provided under the MIT license in [LICENSE](LICENSE). The project uses third-party open-source libraries; their installed distributions include their license notices.

| Component | License | Purpose |
|---|---|---|
| [Python](https://www.python.org/) | PSF | Local runtime |
| [FastAPI](https://github.com/fastapi/fastapi) | MIT | HTTP and WebSocket endpoints |
| [Uvicorn](https://github.com/encode/uvicorn) | BSD-3-Clause | ASGI server |
| [OpenCV](https://opencv.org/) | Apache-2.0 | Computer vision and video |
| [NumPy](https://numpy.org/) | BSD-3-Clause | Numeric processing |
| [SQLite](https://sqlite.org/) | Public domain | Local persistence |
| [HTTPX](https://github.com/encode/httpx) | BSD-3-Clause | Edge telemetry / optional Telegram |
| [websockets](https://github.com/python-websockets/websockets) | BSD-3-Clause | WebSocket protocol |
| [python-dotenv](https://github.com/theskumar/python-dotenv) | BSD-3-Clause | Environment setup |
| [pytest](https://github.com/pytest-dev/pytest) | MIT | Verification |
| [React](https://react.dev/) | MIT | Dashboard |
| [Recharts](https://recharts.org/) | MIT | Trend chart |
| [Lucide](https://lucide.dev/) | ISC | Interface icons |
| [TypeScript](https://www.typescriptlang.org/) | Apache-2.0 | Frontend types |
| [Vite](https://vite.dev/) | MIT | Frontend build |

No reused game, gauge artwork, commercial datasets, pretrained models or third-party footage are bundled. All demo readings originate in rendered frames. Use source and lock files for the specific installed library versions.

## Known limitations

- The radial detector assumes a visible dark needle, light dial, fixed camera position and sufficiently large ROI. Reflection, unusual dial markings, severe perspective skew or partially visible dials may be rejected or require a better view.
- Quality and anomaly scores are heuristic. Accuracy on rendered dials does not establish real-world accuracy.
- The edge transport retries a bounded in-memory queue; long outages may lose old observations. SQLite persists ingested data.
- The dashboard's local preview depends on the edge process running on the same computer as the browser. Default loopback endpoints are intended for a single operator, with no authentication or public camera exposure.
- Real hardware, real footage, hosting and external notification claims are limited to checks actually carried out.
