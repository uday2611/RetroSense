# Deployment audit and release status

**Target** — Vercel static dashboard and a single Render Docker service for a public hardware-free demonstration. The two production builds and the Python service ran locally on Windows. Render deployment verified on 24 Dec 2026: https://retrosense.onrender.com/ serves the dashboard with live synthetic gauges.

| Original blocker | Change | Remaining constraint |
|---|---|---|
| Fixed edge address, same-host API assumptions and development proxy | One build-time API origin, derived WSS, explicit CORS and socket origin checks | Set both real domains and rebuild before sharing |
| Two local processes with one mutable camera, calibration file and database | One ASGI service with a separate reader and memory databases per visitor | Page refresh, expiry and deploys lose session state |
| Public access would expose source paths, stream URLs, telemetry writes, resets and notifications | Hosted routes omit direct ingestion and server input paths. Reset affects only that session. Hosted Telegram is disabled | Desktop services must stay private |
| Server webcam cannot see a visitor's gauge | Browser media capture and local video selection send bounded grayscale frames to OpenCV | HTTPS, permission and bandwidth required. Camera and video use shared non-demo calibration profiles |
| Dashboard claimed on-device processing | Hosted labels identify server processing and temporary sessions | Only share permitted images |
| Copilot had fixed local queries and no Gemini integration | Server-side optional classifier with fixed intents, timeouts and rate budgets | Real credentials and model access still need verification |
| No hosted supervision, dependency lock, Linux recipe or public smoke test | Non-root Dockerfile, Python lock, Blueprint, health endpoint, verification scripts and CI | Linux Docker build and provider checks remain pending |
| Previously pinned Vite version triggered a critical npm audit finding | Updated to 6.4.6 and regenerated npm lock | Follow-up npm audit reported zero findings. This is not an overall security certification |
| No Git remote or cloud target in the workspace | Source ZIP includes deployment manifests and hidden configuration files | Repository publication, service provisioning and HTTPS/WSS verification still require a target |

## Checks performed

- 28 tests passed in a separate Python 3.12 environment installed from requirements-hosted.txt plus pytest. Covered geometry, detector behavior, rejected frames, persistence, alert hysteresis, analytics, isolation, origins, upload validation, rate limits, browser frames and calibration. Gemini success, malformed results, quota and timeout cases used test-only HTTP responses. The running application uses the real API when configured.
- Desktop, hosted loopback and Vercel-mode HTTPS builds passed TypeScript and Vite. The HTTPS build used an example origin for validation. Its JS bundle contained no localhost, 127.0.0.1 or GEMINI_API_KEY strings. Vite reported a large JavaScript chunk of about 612 kB before compression.
- Separate local frontend and hosted API ports exercised CORS, WebSocket snapshots, reconnect, alert transitions, independent temperature readings, rejection gaps, recovery and peak pressure against history. Observed 78 feed updates and a local 95th-percentile delivery time of 0.271 seconds. No public network latency is implied.
- Headless Chromium verified the hosted dashboard, five-point calibration, trends, alarms, English and Hindi answers, simulated camera upload and stop. Desktop Chromium also tested the generated AVI and a return to rendering. The 46-second recording shows the desktop edition. The archive includes the synthetic source fixture and independent labels.
- Remaining acceptance checks include real Vercel/Render deployment, Linux CI, TLS and WSS through provider proxies, capacity under concurrent load, physical devices, a real Gemini request, optional desktop Telegram and end-user flows such as printing and download behavior on mobile. No safety or physical accuracy claim follows from simulation.

The single-worker design supports a bounded public prototype. For long-running industrial monitoring, resolve authentication, tenant permissions, persistent backups, alert delivery guarantees and capacity planning before launch.
