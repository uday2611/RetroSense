# Three-minute RetroSense desktop demo

The supplied MP4 follows [the 46-second script](DEMO-SCRIPT.txt). The longer walkthrough below is for a separate desktop recording. In hosted mode, browser frames travel to the server and session data is temporary.

**Set up:** Run the Windows startup script. Open the local dashboard, with **Synthetic demo** clearly visible. This demo uses generated analog footage. Keep the two default gauges in place.

| Time | Show | Narration |
|---|---|---|
| 0:00–0:20 | Control Room and Live Vision | "RetroSense monitors existing analog instrumentation. This generated tabletop sequence demonstrates local computer vision and a digital monitoring feed." |
| 0:20–0:55 | Calibration screen | Select the pressure gauge's saved configuration, tap Retap points, mark its ROI corners, hub, min tick, and max tick. Show clockwise scale and limits. Test the reading, then save. |
| 0:55–1:15 | Live Vision, Reset demo | Show the ramp from three bar. The chart follows the rendered needle. The second gauge processes independently. Indicate the heuristic quality score. |
| 1:15–1:35 | Threshold events and diagnostics | Warning crosses at roughly 9.4 seconds and critical at 12.9 seconds into the ramp. The in-app timeline logs each severity transition. |
| 1:35–1:55 | Degraded frames and recovery | At 18–24 seconds, the pressure dial is blurred, covered then given an ambiguous second needle. Show null gaps, last valid value age, and a reason. Temperature readings continue. Recovery resumes around 24 seconds. |
| 1:55–2:15 | Copilot | Ask "What was the peak pressure in the last 10 minutes?" Show gauge, value, unit, time and sample count. Switch to Hindi for the closest-limit question if time permits. |
| 2:15–2:40 | Benchmark | Open BENCHMARK.md; describe measured synthetic error, rejection, throughput and feed latency. Explicitly identify any pitch targets that remain untested. |
| 2:40–3:00 | Architecture | "Video stays on the local edge. The backend receives telemetry, stores history and alerts, and restores the dashboard after reconnect." |

**If available:** replace the generated preview with a safe, manually moved tabletop gauge or a labeled local video. Select the appropriate source mode and calibrate again. Keep the hardware stationary, avoid connection to pressurized or powered machinery, and disclose any prerecorded footage. 

Do not claim a deployed URL, calibrated physical accuracy or Telegram delivery unless individually verified. Use this script for a screen recording or judge-facing walkthrough.
