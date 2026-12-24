# RetroSense measurements

Measured locally on Windows 11 using Intel Core i5-13450HX (16 logical processors), Python 3.12.14, OpenCV 4.11.0, and CPU-only processing. Both gauges were evaluated during a deterministic 40-second sequence. Each run sampled 400 frames at 10 reference FPS for 800 gauge observations. Accepted-reading error is absolute deviation from the independently known value, expressed as a percentage of each gauge's full scale. Rejections are counted separately.

## Synthetic rendered frames

| Gauge | Accepted / total | Mean absolute FS error | P95 absolute FS error | Maximum absolute FS error | Rejected |
|---|---:|---:|---:|---:|---:|
| Pressure | 340 / 400 | 0.233% | 0.413% | 0.521% | 15.0% |
| Temperature | 400 / 400 | 0.094% | 0.226% | 0.342% | 0.0% |

All 60 intentionally degraded pressure samples (20 blur, 20 obstruction, 20 double-needle) were rejected. All clear pressure samples and all temperature samples were accepted. Detector throughput was 128.88 input frames per second across both gauges. Rendering plus vision throughput was 105.69 FPS. This unthrottled benchmark measures processing throughput. The live source is paced at approximately 20 input FPS, with telemetry publication targeted at 4 Hz per gauge.

## Prerecorded generated MJPEG video

The generated AVI was decoded with OpenCV and compared against the separate reference CSV. This is still synthetic footage, with compression and decoding included.

| Gauge | Accepted / total | Mean absolute FS error | P95 absolute FS error | Maximum absolute FS error | Rejected |
|---|---:|---:|---:|---:|---:|
| Pressure | 340 / 400 | 0.233% | 0.405% | 0.551% | 15.0% |
| Temperature | 400 / 400 | 0.095% | 0.228% | 0.324% | 0.0% |

All 60 degraded pressure samples were rejected again. Detector throughput was 143.98 input FPS. Including sequential video decoding, sample throughput was 76.33 FPS. Real footage was unavailable for annotation and evaluation.

## Local latency and integration

The live verifier observed 76 distinct pressure samples in the dashboard's WebSocket feed after a demo reset, normal ramp, reconnect and recovery. It recorded:

- Capture to WebSocket feed, p95 0.316 s and maximum 0.369 s.
- Expected warning crossing to visible alert feed, 0.338 s.
- Expected critical crossing to visible alert feed, 0.370 s.
- A rejected-reading history gap, independent temperature monitoring, recovery, reconnect/HTTP snapshot, and copilot peak matched against persisted history.

The local latency measurements use timestamps taken from the camera/edge process and the observer on the same computer. Expected threshold crossing times are calculated separately from the rendered input ramp. The WebSocket feed delivered approximately two distinct observed pressure samples per second during the 38-second observation window. The live edge reported 17.0 FPS in the browser screenshot, and 17.7 FPS during a separate status check. The unthrottled detector benchmark and dashboard publication frequency are reported separately.

The isolated headless Chrome browser test exercised the actual React bundle and edge preview. It observed 48 distinct rendered pressure updates. Capture to visible dashboard DOM was 0.527 s at p95 and 0.692 s maximum. Warning crossing to visible event was 0.398 s, and critical crossing to visible event was 0.591 s. The UI test verified five taps on the resized preview, a valid test reading, saved calibration, rendered history chart, threshold transitions, unreadable state and independent second-gauge recovery, English and Hindi copilot evidence, and switching to the labeled prerecorded fixture and back.

The automated five-tap calibration sequence, from its first ROI tap through return to the dashboard after saving, took 0.598 s with gauge configuration fields already filled. This is a UI automation measurement. A person's full calibration time, including entering the scale and threshold fields, remains unmeasured.

## Pitch targets

| Pitch target | Status |
|---|---|
| Accepted readings within ±2% of full scale | Measured and met for synthetic rendered and prerecorded frames |
| Frame capture to dashboard update under 2 s | Measured and met in browser DOM (max 0.692 s) |
| Threshold crossing to in-app alert under 10 s | Measured and met in browser DOM (max 0.591 s) |
| At least 15 processed FPS on laptop GPU | Untested (CPU-only prototype) |
| Calibration under 1 minute | Full human calibration untested; automated prefilled five-tap sequence measured at 0.598 s |

Real camera accuracy, manually annotated real footage, GPU processing, Telegram delivery, and hosted performance remain untested.

## Commands and verification results

```powershell
.\.venv\Scripts\python.exe -m pytest -q --basetemp data/pytest
.\.venv\Scripts\python.exe -m scripts.generate_fixture
.\.venv\Scripts\python.exe -m scripts.benchmark
.\.venv\Scripts\python.exe -m scripts.benchmark --video --output data/video-benchmark.json
# dashboard directory:
npm.cmd run build
# repository root, with start.ps1 running:
.\.venv\Scripts\python.exe -m scripts.verify_live
node scripts/verify_browser.mjs
```

The 20 focused tests passed, including a final rerun in 3.14 seconds. TypeScript and the production Vite build passed. Python dependency compatibility and npm's installed dependency tree were checked. The local FastAPI and edge processes started successfully using the PowerShell startup script. After a full process restart, the saved ROI and tap coordinates matched the UI-saved calibration exactly, gauge histories reloaded from SQLite, both gauges resumed fresh readings, and the dashboard returned HTTP 200. The generated AVI and label CSV were written and decoded for the video benchmark. The browser screenshot is available under `data/dashboard.png` after verification.
