import json
import os
import sqlite3
import statistics
import threading
import time
from pathlib import Path
from .models import GaugeConfig, Reading

STALE_SECONDS = 4
OFFLINE_SECONDS = 10


def threshold_level(value, prior, warning, critical, hysteresis):
    if value >= critical or (prior == "critical" and value >= critical-hysteresis):
        return "critical"
    if value >= warning or (prior in ("warning", "critical") and value >= warning-hysteresis):
        return "warning"
    return "normal"


def freshness(latest, now):
    if not latest or now-latest["captured_at"] > OFFLINE_SECONDS or latest["status"] == "offline":
        return "offline"
    if now-latest["captured_at"] > STALE_SECONDS:
        return "stale"
    return latest["status"]


class Store:
    def __init__(self, path, *, notifications=True):
        self.notifications = notifications
        if str(path) != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            PRAGMA foreign_keys=ON;
            CREATE TABLE IF NOT EXISTS gauges (
                id TEXT PRIMARY KEY, config TEXT NOT NULL, demo INTEGER NOT NULL,
                level TEXT NOT NULL DEFAULT 'normal', last_alert REAL
            );
            CREATE TABLE IF NOT EXISTS readings (
                event_id TEXT PRIMARY KEY, gauge_id TEXT NOT NULL REFERENCES gauges(id) ON DELETE CASCADE,
                captured_at REAL NOT NULL, received_at REAL NOT NULL, source TEXT NOT NULL,
                status TEXT NOT NULL, value REAL, quality REAL NOT NULL, reason TEXT NOT NULL,
                processed_fps REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS readings_gauge_time ON readings(gauge_id,captured_at);
            CREATE TABLE IF NOT EXISTS events (
                id TEXT PRIMARY KEY, gauge_id TEXT NOT NULL REFERENCES gauges(id) ON DELETE CASCADE,
                captured_at REAL NOT NULL, created_at REAL NOT NULL, level TEXT NOT NULL,
                previous_level TEXT NOT NULL, value REAL NOT NULL, unit TEXT NOT NULL,
                delivery TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS events_time ON events(captured_at);
        """)

    def register(self, cal: GaugeConfig):
        config = cal.model_dump(include={"id", "name", "minimum", "maximum", "unit", "warning", "critical", "hysteresis", "cooldown", "demo"})
        with self.lock, self.db:
            result = self.db.execute("""INSERT INTO gauges(id,config,demo) VALUES(?,?,?)
                ON CONFLICT(id) DO UPDATE SET config=excluded.config WHERE gauges.demo=excluded.demo""",
                (cal.id, json.dumps(config), int(cal.demo)))
            if result.rowcount == 0:
                raise ValueError("A gauge ID cannot change between demo and non-demo data.")

    def reset_demo(self):
        with self.lock, self.db:
            self.db.execute("DELETE FROM gauges WHERE demo=1")

    def ingest(self, reading: Reading):
        with self.lock, self.db:
            gauge = self.db.execute("SELECT * FROM gauges WHERE id=?", (reading.gauge_id,)).fetchone()
            if gauge is None:
                raise KeyError("Unknown gauge")
            latest = self.db.execute("SELECT MAX(captured_at) FROM readings WHERE gauge_id=?", (reading.gauge_id,)).fetchone()[0]
            cur = self.db.execute("""INSERT OR IGNORE INTO readings VALUES(?,?,?,?,?,?,?,?,?,?)""",
                (reading.event_id, reading.gauge_id, reading.captured_at, time.time(), reading.source,
                 reading.status, reading.value, reading.quality, reading.reason, reading.processed_fps))
            if cur.rowcount == 0 or reading.value is None or (latest is not None and reading.captured_at < latest):
                return None
            config = json.loads(gauge["config"])
            level = threshold_level(reading.value, gauge["level"], config["warning"], config["critical"], config["hysteresis"])
            if level == gauge["level"]:
                return None
            now = time.time()
            delivery = "in-app"
            telegram = self.notifications and bool(os.getenv("TELEGRAM_BOT_TOKEN") and os.getenv("TELEGRAM_CHAT_ID"))
            if telegram and level != "normal":
                cooled = gauge["last_alert"] is None or now-gauge["last_alert"] >= config["cooldown"]
                delivery = "pending" if cooled or level == "critical" else "cooldown"
            event = dict(id=f"alert-{reading.event_id}", gauge_id=reading.gauge_id, captured_at=reading.captured_at,
                         created_at=now, level=level, previous_level=gauge["level"], value=reading.value,
                         unit=config["unit"], delivery=delivery)
            self.db.execute("INSERT INTO events VALUES(:id,:gauge_id,:captured_at,:created_at,:level,:previous_level,:value,:unit,:delivery)", event)
            self.db.execute("UPDATE gauges SET level=?,last_alert=CASE WHEN ?='pending' THEN ? ELSE last_alert END WHERE id=?",
                            (level, delivery, now, reading.gauge_id))
            return {**event, "name": config["name"]}

    def delivery(self, event_id, status):
        with self.lock, self.db:
            self.db.execute("UPDATE events SET delivery=? WHERE id=?", (status, event_id))

    def snapshot(self, now=None):
        now = time.time() if now is None else now
        with self.lock:
            gauges = []
            for row in self.db.execute("SELECT * FROM gauges ORDER BY demo DESC,id").fetchall():
                config = json.loads(row["config"])
                history = [dict(r) for r in self.db.execute("""SELECT captured_at,value,status,quality
                    FROM readings WHERE gauge_id=? AND captured_at>=? ORDER BY captured_at""", (row["id"], now-300))]
                latest = self.db.execute("SELECT * FROM readings WHERE gauge_id=? ORDER BY captured_at DESC LIMIT 1", (row["id"],)).fetchone()
                valid = self.db.execute("SELECT * FROM readings WHERE gauge_id=? AND value IS NOT NULL ORDER BY captured_at DESC LIMIT 1", (row["id"],)).fetchone()
                last = dict(valid) if valid else None
                status = freshness(latest, now)
                if status == "fresh" and last and now-last["captured_at"] > STALE_SECONDS:
                    status = "stale"
                gauges.append({**config, "level": row["level"], "status": status,
                    "latest": dict(latest) if latest else None, "last_valid": last,
                    "age": max(0, now-last["captured_at"]) if last else None,
                    "history": history[-1600:], "analytics": analytics(history, config, now, status)})
            events = [dict(r) for r in self.db.execute("""SELECT events.*,json_extract(gauges.config,'$.name') AS name
                FROM events JOIN gauges ON gauges.id=events.gauge_id ORDER BY created_at DESC LIMIT 100""")]
            return {"server_time": now, "gauges": gauges, "events": events}

    def copilot(self, question, now=None):
        now = time.time() if now is None else now
        q = question.casefold()
        hindi = any("\u0900" <= c <= "\u097f" for c in q)
        with self.lock:
            if any(word in q for word in ["peak", "highest", "maximum", "अधिकतम", "सबसे ज्यादा", "सबसे अधिक"]) and any(word in q for word in ["pressure", "दबाव", "bar"]):
                start = now-600
                rows = self.db.execute("""SELECT r.value,r.captured_at,g.config FROM readings r JOIN gauges g ON g.id=r.gauge_id
                   WHERE r.captured_at BETWEEN ? AND ? AND r.value IS NOT NULL AND
                   (json_extract(g.config,'$.unit')='bar' OR lower(json_extract(g.config,'$.name')) LIKE '%pressure%') ORDER BY r.value DESC""", (start, now)).fetchall()
                if rows:
                    by_unit = {}
                    for row in rows:
                        cal = json.loads(row["config"])
                        by_unit.setdefault(cal["unit"], dict(gauge=cal["name"], value=row["value"], unit=cal["unit"], time=row["captured_at"]))
                    evidence = list(by_unit.values())
                    answer = " ".join(
                        f"{r['gauge']} reached {r['value']:.2f} {r['unit']}." if not hindi
                        else f"{r['gauge']} का अधिकतम दबाव {r['value']:.2f} {r['unit']} था।"
                        for r in evidence
                    )
                    return dict(answer=answer, start=start, end=now, samples=len(rows), evidence=evidence)
                return unavailable(start, now, hindi)
            if any(word in q for word in ["closest", "nearest", "limit", "सीमा", "करीब"]):
                start = now-STALE_SECONDS
                candidates = [g for g in self.snapshot(now)["gauges"] if g["status"]=="fresh" and g["last_valid"]]
                if not candidates:
                    return unavailable(start, now, hindi)
                g = min(candidates, key=lambda g: (g["critical"]-g["last_valid"]["value"])/(g["maximum"]-g["minimum"]))
                v = g["last_valid"]["value"]
                answer = f"{g['name']} is closest to its critical limit, at {v:.2f} {g['unit']} (limit {g['critical']} {g['unit']})." if not hindi else f"{g['name']} सीमा के सबसे करीब है। वर्तमान मान {v:.2f} {g['unit']}, सीमा {g['critical']} {g['unit']}।"
                return dict(answer=answer, start=start, end=now, samples=len(candidates), evidence=[dict(gauge=g["name"],value=v,unit=g["unit"],time=g["last_valid"]["captured_at"])])
            if any(word in q for word in ["alert", "shift", "अलर्ट", "चेतावनी", "शिफ्ट"]):
                start = now-8*3600
                events = [dict(r) for r in self.db.execute("""SELECT e.*,json_extract(g.config,'$.name') AS gauge
                    FROM events e JOIN gauges g ON g.id=e.gauge_id WHERE e.captured_at BETWEEN ? AND ?
                    AND e.level!='normal' ORDER BY e.captured_at DESC""", (start, now))]
                return dict(answer=(f"{len(events)} alert transitions in the last 8 hours." if not hindi else f"पिछले 8 घंटों में {len(events)} अलर्ट आए।"),
                    start=start, end=now, samples=len(events), evidence=events[:50])
            return dict(answer="Choose a supported question about peak pressure (10 min), closest limit, or shift alerts (8 h)." if not hindi else "दबाव, सीमा या शिफ्ट अलर्ट के बारे में पूछें।", start=None, end=now, samples=0, evidence=[])


def unavailable(start, now, hindi):
    return dict(answer="No valid observations in the requested time range." if not hindi else "इस समय सीमा में मान्य रीडिंग उपलब्ध नहीं हैं।", start=start, end=now, samples=0, evidence=[])


def analytics(history, config, now, status):
    recent = [r for r in history if r["value"] is not None and now-r["captured_at"] <= 60]
    result = dict(samples=len(recent), window_seconds=60, updated_at=recent[-1]["captured_at"] if recent else None,
                  rate=None, eta=None, anomaly=None, reason="Need at least 6 recent valid observations")
    if status != "fresh":
        result["reason"] = "Current reading is unavailable or stale"
        return result
    if len(recent) < 6:
        return result
    x = [r["captured_at"]-recent[0]["captured_at"] for r in recent]
    y = [r["value"] for r in recent]
    if x[-1] < 3:
        return result
    slope, intercept = statistics.linear_regression(x, y)
    median = statistics.median(y[:-1])
    mad = statistics.median(abs(value-median) for value in y[:-1])
    result["anomaly"] = round(abs(y[-1]-median)/max(1.4826*mad, (config["maximum"]-config["minimum"])*.005), 2)
    result["rate"] = round(float(slope*60), 3)
    mean = statistics.mean(y)
    variance = sum((value-mean)**2 for value in y)
    residual = sum((value-(slope*seconds+intercept))**2 for seconds, value in zip(x, y))
    r_squared = 1-residual/variance if variance > 1e-9 else 0
    if y[-1] >= config["critical"]:
        result["reason"] = "Critical limit reached"
    elif slope <= 0 or r_squared < .75:
        result["reason"] = "Trend is flat, falling, or inconsistent"
    else:
        result["eta"] = round(float((config["critical"]-y[-1])/slope), 1)
        result["reason"] = "Linear estimate from recent valid observations"
    return result
