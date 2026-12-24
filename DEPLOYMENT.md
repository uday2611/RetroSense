# Deploying RetroSense

## Render-only deployment

Create one **Docker Web Service** inside your Render project. Select the RetroSense GitHub repository, branch `main`, and the root `Dockerfile`. Leave the root directory empty, use one instance, and set the health check path to `/api/health`. You can also import the root `render.yaml` as a Blueprint if creating a new service.

The Docker build compiles the React dashboard and copies it into the Python image. The dashboard, API and WebSocket use the same domain. Render supplies `RENDER_EXTERNAL_URL` automatically. Set `ALLOWED_ORIGINS` only to add another exact HTTPS origin, such as a custom domain. If no origin is available during local testing, explicitly set `ALLOW_LOCAL_HTTP=1` and set `ALLOWED_ORIGINS` to the loopback origin. An optional `GEMINI_API_KEY` belongs in Render's secret environment variables.

After deploying, open the service URL and confirm the two synthetic gauges appear and live updates connect. Check `/api/health` on that same domain. Submit the service URL as the public dashboard link.

## Separate Vercel frontend

This configuration targets a public, temporary demonstration on Vercel and Render. Keep the desktop edition for private persistent monitoring. Never expose the desktop servers, camera URLs or unauthenticated ingestion routes to the internet.

## First deployment

1. Push the source tree, including dotfiles, to your own GitHub repository. Keep the root Dockerfile, render.yaml, dashboard and retrosense at the repository root. Do not commit .env, local databases, recordings of real equipment, caches or virtual environments.
2. Choose the final Vercel project name or a custom domain. Use the exact production origin for the steps below. If Vercel assigns a different domain, update Render after deployment.
3. In Render, create a Blueprint from the repository using [render.yaml](render.yaml). Review the plan, region and pricing before applying. Enter ALLOWED_ORIGINS with the full frontend origin, for example `https://retrosense-example.vercel.app`. No trailing slash, path, wildcard or quotes. A comma-separated list allows additional exact domains. Use a separate backend for untrusted previews.
4. Alternatively create a Render Docker web service from the repository root. Select the root Dockerfile, one instance, health path `/api/health`, and set ALLOWED_ORIGINS. Keep the image command. The non-root container uses Python 3.12, one Uvicorn worker, the platform PORT and a single public listener. The service should answer `GET https://YOUR-SERVICE.onrender.com/api/health` with `{"status":"ok"}`.
5. In Vercel import the repository. Set Root Directory to **dashboard**, framework Vite, Node 22, install with `npm ci`, output `dist`. Keep [vercel.json](dashboard/vercel.json) defaults. Set **VITE_API_ORIGIN** to the Render HTTPS origin without a trailing slash. Deploy. Changes to this public build variable require a fresh build.
6. Confirm the deployed Vercel origin matches ALLOWED_ORIGINS, including any redirect to a canonical hostname. Save/redeploy Render if needed. Only publish the Vercel URL to judges. The API root has no web page. No key, webcam, account or desktop installation is required to use the synthetic demo.
7. Open a fresh tab. Check both dials, WebSocket connected, Live Vision preview and Trend Intelligence. Reset demo and observe the 40-second cycle. Warning begins around 9.4 s, critical around 12.9 s. Pressure becomes unreadable at 18–24 s while temperature continues. Check recovery and Alarm Centre. Ask for peak pressure and confirm the answer has evidence. Verify another tab is unaffected by reset.

Vercel and Render terminate TLS. The frontend derives WSS from the API URL and opens /ws directly on Render. There is no Vercel WebSocket proxy. Vercel navigation uses URL fragments. CORS and WebSocket origins are checked separately. Both services must use HTTPS externally. The internal container health probe alone uses loopback.

## Configuration

| Variable | Location | Value and behavior |
|---|---|---|
| VITE_API_ORIGIN | Vercel | Required public Render origin. Unset only in desktop builds. |
| ALLOWED_ORIGINS | Render | Required exact HTTPS origins. Include each trusted custom domain explicitly. |
| MAX_SESSIONS | Render | Default 6. Keep one replica and one worker. Load test before changing. |
| GEMINI_API_KEY | Render secret | Optional. Set only on the server. Never commit or expose through VITE variables. |
| GEMINI_MODEL | Render | Defaults to gemini-2.5-flash. Select a generateContent model enabled for your account. |
| RETROSENSE_HOSTED | Docker image | Fixed to 1. The public entry point is retrosense.hosted:app. |
| PORT | Runtime | Defaults to 10000. The provider may override it. |
| ALLOW_LOCAL_HTTP | Local testing only | Set to 1 for loopback testing. Leave unset on Render. |

Local-only DB, calibration paths and Telegram options are in .env.example. Do not supply Telegram credentials to the public demo. Hosted delivery is in-app only. Hardware camera indices, RTSP addresses and server file paths are deliberately unavailable in hosted mode.

## Copilot and privacy

The original code matched three English and Hindi query families. Supported prompts run deterministic SQL with bound parameters. Optional Gemini classifies other phrasing as PEAK, LIMIT, ALERTS or unknown. Only the question and classifier instructions go to Google. No frames, telemetry, database access, keys in URLs or generated SQL. Answers always come from the session database. Check the provider label and time range. An unrecognized question may be misclassified. Do not enter personal or confidential information.

Without credentials, or on upstream timeout, rejection, malformed result, blocked output or exhausted provider budget, the built-in answer or supported-question guidance remains available. Each session gets 10 questions per minute. Provider attempts are limited to 20 per minute and 300 per rolling day per process. Provider requests have a five-second HTTP timeout and six-second overall deadline. Public HTTP handlers have a twelve-second deadline. The browser stops waiting after fifteen seconds. Restarting clears counters. Set provider quotas independently and rotate any exposed key.

Each page generates a new random capability. It travels as X-Session on HTTP and a WebSocket subprotocol on the encrypted connection. Do not log these headers. This separates anonymous visitors. It provides no user identity or durable authorization. Do not use this deployment with sensitive feeds. Access requires an allowed browser origin, but non-browser clients can supply origin headers. Use an authenticated gateway, per-client network limits, durable tenant storage, monitoring and an external quota store before operating as a multi-user industrial service.

## Browser input

Select Live Vision, then Live camera or Prerecorded video. Choose a browser-decodable file if applicable and press Start input. Grant camera permission only for footage you can share. On HTTPS, supported browsers use getUserMedia. The browser letterboxes each frame, sends 640 × 480 grayscale pixels over HTTPS and waits for completion before sending the next frame. No audio or server path is requested. Allow up to about 1 MB/s upstream plus preview and telemetry. Pause stops uploads but keeps the device open. Stop capture releases the stream and restores synthetic mode. Close the tab to end the session. Use a stationary dial and Calibration Lab to mark the region, hub, minimum and maximum ticks. Save a new ID. A browser video can have different geometry from the bundled desktop fixture.

Frames are processed in server memory. Current frame and calibration are temporary. Live camera and browser video share non-demo calibration profiles, so recalibrate for different geometry. Readings and alarms are separated by input mode. Reset removes synthetic profiles and history only. The desktop edition retains its local OpenCV file and stream support, SQLite history, Telegram integration and local-only preview.

## Verification

Use a clean Python 3.12 virtual environment and Node 22. From the root in PowerShell run

```powershell
python -m pip install -r requirements-hosted.txt pytest==8.3.5
python -m pytest -q tests
npm.cmd ci --prefix dashboard
docker build -t retrosense .
docker run --rm -p 127.0.0.1:9012:10000 -e ALLOW_LOCAL_HTTP=1 -e ALLOWED_ORIGINS=http://127.0.0.1:9011 retrosense
```

In another terminal run

```powershell
$env:VITE_API_ORIGIN='http://127.0.0.1:9012'
npm.cmd --prefix dashboard run build -- --outDir ../data/hosted-ui
python -m http.server 9011 --bind 127.0.0.1 --directory data/hosted-ui
```

Without Docker, set ALLOW_LOCAL_HTTP=1, RETROSENSE_HOSTED=1 and ALLOWED_ORIGINS=http://127.0.0.1:9011 in the server environment. Run `python -m uvicorn retrosense.hosted:app --host 127.0.0.1 --port 9012 --no-access-log`.

From a third terminal, set these variables to the two loopback origins or the real HTTPS origins after deployment. Both verifiers create separate temporary hosted sessions. Omitting HOSTED_API or HOSTED_UI invokes the corresponding desktop verifier, which resets local synthetic data.

```powershell
$env:HOSTED_API='https://YOUR-SERVICE.onrender.com'
$env:HOSTED_UI='https://YOUR-PROJECT.vercel.app'
python -m scripts.verify_live
node scripts/verify_browser.mjs
```

Set CHROME_PATH to an installed Chromium executable if needed. The hosted browser run uses a simulated Chromium media device. Verify a physical webcam separately with permission. The Python test checks reconnect, thresholds, gaps and peak evidence. Browser tests check calibration, recovery, trend chart, alarm history and bilingual prompts. See [Linux CI](.github/workflows/deployment.yml) for the Docker sequence. The browser test assumes a responsive service. Wake a cold instance with the health check first.

## Operations and failure modes

- A visitor can use up to six gauges, one socket, 180 HTTP requests per ten seconds and 60 frame uploads per ten seconds. Creation is limited to 30 sessions per minute with 240 HTTP requests per second globally. A 429 means wait before retrying. A capacity 503 can require closing idle tabs and waiting 90 seconds.
- One process owns session state and a supervised frame loop. Health returns 503 if that loop exits or stops progressing. A deployment or restart discards sessions. Refresh creates a new session. Disconnected sessions expire after about 90 seconds. Readings are pruned after about 10.5 minutes, events after eight hours. The dashboard uses five minutes of history and 100 events. Capture processing idles after ten seconds without activity. Do not enable horizontal scaling or multiple workers.
- A missing origin, 403, blank preview or reconnect loop usually means a domain mismatch or a missing build variable. Check the HTTPS snapshot and the WSS upgrade in browser developer tools. For webcam failures check HTTPS, OS permissions, camera availability and bandwidth. If a restarted server loses camera state, stop capture and restart input.
- Monitor CPU, memory, bandwidth, error rates, Gemini quota and latency under expected load. An idle provider instance may need time to start. Use an always-on plan for a scheduled demo if needed. Roll back both services to the last tested commit and recheck the API origin and allowlist. Public session state cannot be restored.
- This version is for advisory observation. The synthetic tests do not establish accuracy on physical machinery. No safety interlock, machine actuation, durable user accounts, hosted Telegram delivery or guaranteed service capacity is provided.

Implementation references include the [Render Blueprint specification](https://render.com/docs/blueprint-spec), [Render WebSockets](https://render.com/docs/websocket), [Vercel project configuration](https://vercel.com/docs/project-configuration/vercel-json), [Gemini generateContent](https://ai.google.dev/gemini-api/docs/text-generation) and [browser media permissions](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia).
