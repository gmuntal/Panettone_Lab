import os
import json
import sqlite3
import time
import threading
from contextlib import contextmanager
from datetime import datetime, timezone

from .config import settings
from .growth_detection import DEFAULT_ROI


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def init_db() -> None:
    os.makedirs(settings.data_dir, exist_ok=True)
    os.makedirs(settings.photo_dir, exist_ok=True)
    _backup_before_v010_migration()
    _backup_before_v011_migration()
    with connect() as db:
        db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS readings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            captured_at TEXT NOT NULL,
            temperature_c REAL,
            humidity_rh REAL,
            sensor_ok INTEGER NOT NULL DEFAULT 0,
            error TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_readings_captured ON readings(captured_at);
        CREATE TABLE IF NOT EXISTS dough_probe_settings (
            id INTEGER PRIMARY KEY CHECK(id=1),
            enabled INTEGER NOT NULL DEFAULT 0,
            url TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1
        );
        CREATE TABLE IF NOT EXISTS dough_probe_readings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            captured_at TEXT NOT NULL,
            temperature_c REAL,
            raw_temperature_c REAL,
            offset_c REAL,
            sensor_ok INTEGER NOT NULL DEFAULT 0,
            error TEXT,
            device_id TEXT,
            sensor_rom TEXT,
            boot_id TEXT,
            sample_sequence INTEGER,
            sample_age_ms REAL,
            rssi_dbm INTEGER,
            config_revision INTEGER NOT NULL,
            fermentation_id INTEGER REFERENCES fermentations(id)
        );
        CREATE INDEX IF NOT EXISTS idx_dough_probe_time ON dough_probe_readings(captured_at,id);
        CREATE INDEX IF NOT EXISTS idx_dough_probe_fermentation ON dough_probe_readings(fermentation_id,captured_at);
        CREATE TABLE IF NOT EXISTS photos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            captured_at TEXT NOT NULL,
            filename TEXT NOT NULL,
            growth_score REAL,
            growth_detected INTEGER,
            analysis_json TEXT,
            camera_ok INTEGER NOT NULL DEFAULT 0,
            error TEXT,
            important INTEGER NOT NULL DEFAULT 0,
            archived_at TEXT,
            archived_filename TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_photos_captured ON photos(captured_at);
        CREATE TABLE IF NOT EXISTS growth_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS monitoring_control (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            active INTEGER NOT NULL DEFAULT 0,
            changed_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS fermentations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            started_at TEXT NOT NULL,
            ended_at TEXT,
            starter_mass_g REAL,
            flour_g REAL,
            water_g REAL,
            flour_type TEXT,
            hydration_pct REAL,
            initial_ph REAL,
            initial_dough_temp_c REAL,
            target_fermenter_temp_c REAL,
            notes TEXT,
            archived_at TEXT,
            archive_filename TEXT,
            archive_sample_minutes INTEGER,
            archive_saved_bytes INTEGER,
            camera_enabled INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS idx_fermentations_started ON fermentations(started_at);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_fermentations_one_active
            ON fermentations((1)) WHERE ended_at IS NULL;
        CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fermentation_id INTEGER REFERENCES fermentations(id),
            occurred_at TEXT NOT NULL,
            event_type TEXT NOT NULL,
            starter_mass_g REAL,
            flour_g REAL,
            water_g REAL,
            flour_type TEXT,
            hydration_pct REAL,
            ph REAL,
            dough_temp_c REAL,
            target_temp_c REAL,
            details TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_events_occurred ON events(occurred_at);
        CREATE INDEX IF NOT EXISTS idx_events_fermentation_time ON events(fermentation_id,occurred_at);
        CREATE TABLE IF NOT EXISTS fermenter_settings (
            id INTEGER PRIMARY KEY CHECK (id=1),
            mode TEXT NOT NULL DEFAULT 'stopped',
            target_c REAL NOT NULL DEFAULT 27.0,
            hysteresis_c REAL NOT NULL DEFAULT 0.3,
            min_switch_seconds INTEGER NOT NULL DEFAULT 60,
            max_on_seconds INTEGER NOT NULL DEFAULT 1800,
            overtemp_c REAL NOT NULL DEFAULT 35.0,
            schedule_enabled INTEGER NOT NULL DEFAULT 0,
            continuous INTEGER NOT NULL DEFAULT 1,
            schedule_start TEXT NOT NULL DEFAULT '00:00',
            schedule_end TEXT NOT NULL DEFAULT '23:59',
            manual_on INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS fermenter_runtime (
            id INTEGER PRIMARY KEY CHECK (id=1),
            observed_at TEXT,
            temperature_c REAL,
            humidity_rh REAL,
            sensor_ok INTEGER NOT NULL DEFAULT 0,
            error TEXT,
            switch0_on INTEGER,
            switch1_on INTEGER,
            simulated_heater_on INTEGER NOT NULL DEFAULT 0,
            reason TEXT NOT NULL DEFAULT 'stopped',
            heater_on_since TEXT,
            last_switch_at TEXT,
            lockout_reason TEXT,
            test_started_at TEXT,
            test_until TEXT,
            test_duration_seconds INTEGER,
            test_status TEXT
        );
        CREATE TABLE IF NOT EXISTS fermenter_actions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            occurred_at TEXT NOT NULL,
            fermentation_id INTEGER REFERENCES fermentations(id),
            event_type TEXT NOT NULL,
            mode TEXT NOT NULL,
            temperature_c REAL,
            target_c REAL,
            simulated_heater_on INTEGER NOT NULL,
            details TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_fermenter_actions_time ON fermenter_actions(occurred_at,id);
        CREATE INDEX IF NOT EXISTS idx_fermenter_actions_fermentation ON fermenter_actions(fermentation_id,occurred_at);
        CREATE TABLE IF NOT EXISTS fermentation_period_edits (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            fermentation_id INTEGER NOT NULL REFERENCES fermentations(id),
            edited_at TEXT NOT NULL,
            previous_started_at TEXT NOT NULL,
            previous_ended_at TEXT,
            new_started_at TEXT NOT NULL,
            new_ended_at TEXT NOT NULL,
            operation TEXT NOT NULL DEFAULT 'adjust',
            photos_removed INTEGER NOT NULL DEFAULT 0,
            recovery_zip TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_period_edits_fermentation ON fermentation_period_edits(fermentation_id,edited_at);
        CREATE TABLE IF NOT EXISTS push_subscriptions (
            endpoint TEXT PRIMARY KEY,
            p256dh TEXT NOT NULL,
            auth TEXT NOT NULL,
            created_at TEXT NOT NULL,
            last_sent_at TEXT,
            last_error TEXT
        );
        CREATE TABLE IF NOT EXISTS push_preferences (
            id INTEGER PRIMARY KEY CHECK(id=1),
            critical_enabled INTEGER NOT NULL DEFAULT 1,
            warning_enabled INTEGER NOT NULL DEFAULT 1,
            fermentation_enabled INTEGER NOT NULL DEFAULT 1,
            storage_enabled INTEGER NOT NULL DEFAULT 1,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS push_outbox (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            dedupe_key TEXT NOT NULL UNIQUE,
            category TEXT NOT NULL,
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            created_at TEXT NOT NULL,
            sent_at TEXT,
            attempts INTEGER NOT NULL DEFAULT 0,
            last_error TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_push_outbox_pending ON push_outbox(sent_at,created_at);
        """)
        # Add nullable links in place. Existing readings and photographs remain untouched.
        for table in ("readings", "photos"):
            columns = {row[1] for row in db.execute(f"PRAGMA table_info({table})")}
            if "fermentation_id" not in columns:
                db.execute(f"ALTER TABLE {table} ADD COLUMN fermentation_id INTEGER REFERENCES fermentations(id)")
            db.execute(f"CREATE INDEX IF NOT EXISTS idx_{table}_fermentation ON {table}(fermentation_id)")
        photo_columns = {row[1] for row in db.execute("PRAGMA table_info(photos)")}
        for name, declaration in (("important", "INTEGER NOT NULL DEFAULT 0"),
                                  ("archived_at", "TEXT"), ("archived_filename", "TEXT")):
            if name not in photo_columns:
                db.execute(f"ALTER TABLE photos ADD COLUMN {name} {declaration}")
        fermentation_columns = {row[1] for row in db.execute("PRAGMA table_info(fermentations)")}
        for name, declaration in (("archived_at", "TEXT"), ("archive_filename", "TEXT"),
                                  ("archive_sample_minutes", "INTEGER"), ("archive_saved_bytes", "INTEGER"),
                                  ("camera_enabled", "INTEGER NOT NULL DEFAULT 1")):
            if name not in fermentation_columns:
                db.execute(f"ALTER TABLE fermentations ADD COLUMN {name} {declaration}")
        runtime_columns = {row[1] for row in db.execute("PRAGMA table_info(fermenter_runtime)")}
        for name, declaration in (("test_started_at", "TEXT"), ("test_until", "TEXT"),
                                  ("test_duration_seconds", "INTEGER"), ("test_status", "TEXT")):
            if name not in runtime_columns:
                db.execute(f"ALTER TABLE fermenter_runtime ADD COLUMN {name} {declaration}")
        db.execute("INSERT OR IGNORE INTO monitoring_control(id,active,changed_at) VALUES(1,0,?)",
                   (utc_now(),))
        db.execute("INSERT OR IGNORE INTO dough_probe_settings(id,enabled,url) VALUES(1,?,?)",
                   (int(settings.dough_probe_enabled), settings.dough_probe_url))
        db.execute("INSERT OR IGNORE INTO fermenter_settings(id,updated_at) VALUES(1,?)", (utc_now(),))
        db.execute("INSERT OR IGNORE INTO fermenter_runtime(id) VALUES(1)")
        db.execute("INSERT OR IGNORE INTO push_preferences(id,updated_at) VALUES(1,?)", (utc_now(),))
    from .growth_analysis import initialize
    initialize()


def _backup_before_v010_migration():
    path = settings.database_path
    if not os.path.isfile(path) or os.path.getsize(path) == 0:
        return
    source = sqlite3.connect(path, timeout=15)
    try:
        tables = {row[0] for row in source.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not tables:
            return
        photo_columns = {row[1] for row in source.execute("PRAGMA table_info(photos)")} if "photos" in tables else set()
        fermentation_columns = ({row[1] for row in source.execute("PRAGMA table_info(fermentations)")}
                                if "fermentations" in tables else set())
        needs_backup = ("important" not in photo_columns or "archived_at" not in photo_columns
                        or "archived_at" not in fermentation_columns
                        or "push_subscriptions" not in tables)
        if not needs_backup:
            return
        backup_dir = os.path.join(settings.data_dir, "backups")
        os.makedirs(backup_dir, exist_ok=True)
        destination_path = os.path.join(backup_dir, f"pre-v0.10.0-{time.time_ns()}.sqlite3")
        destination = sqlite3.connect(destination_path)
        try:
            source.backup(destination)
        finally:
            destination.close()
        os.chmod(destination_path, 0o600)
    except Exception as exc:
        raise RuntimeError("No es pot fer una còpia coherent de SQLite abans de la migració v0.10.0") from exc
    finally:
        source.close()


def _backup_before_v011_migration():
    """Snapshot SQLite before adding the camera flag, test state, and edit audit."""
    path = settings.database_path
    if not os.path.isfile(path) or os.path.getsize(path) == 0:
        return
    source = sqlite3.connect(path, timeout=15)
    try:
        tables = {row[0] for row in source.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not tables:
            return
        fermentation_columns = ({row[1] for row in source.execute("PRAGMA table_info(fermentations)")}
                                if "fermentations" in tables else set())
        runtime_columns = ({row[1] for row in source.execute("PRAGMA table_info(fermenter_runtime)")}
                           if "fermenter_runtime" in tables else set())
        if ("camera_enabled" in fermentation_columns and
            {"test_started_at", "test_until", "test_duration_seconds", "test_status"}.issubset(runtime_columns) and
            "fermentation_period_edits" in tables):
            return
        backup_dir = os.path.join(settings.data_dir, "backups")
        os.makedirs(backup_dir, exist_ok=True)
        destination_path = os.path.join(backup_dir, f"pre-v0.11.0-{time.time_ns()}.sqlite3")
        destination = sqlite3.connect(destination_path)
        try:
            source.backup(destination)
        finally:
            destination.close()
        os.chmod(destination_path, 0o600)
    except Exception as exc:
        raise RuntimeError("No es pot fer una còpia coherent de SQLite abans de la migració v0.11.0") from exc
    finally:
        source.close()


def monitoring_state():
    with connect() as db:
        row = db.execute("SELECT active,changed_at FROM monitoring_control WHERE id=1").fetchone()
    return {"active": bool(row["active"]), "changed_at": row["changed_at"]}


def photo_capture_enabled():
    """Keep camera capture independent: a session may explicitly disable photos."""
    with connect() as db:
        row = db.execute("SELECT camera_enabled FROM fermentations WHERE ended_at IS NULL ORDER BY started_at DESC LIMIT 1").fetchone()
    if row:
        return bool(row[0])
    return monitoring_state()["active"]


def set_monitoring_active(active):
    with connect() as db:
        db.execute("UPDATE monitoring_control SET active=?,changed_at=? WHERE id=1",
                   (int(bool(active)), utc_now()))
    return monitoring_state()


@contextmanager
def connect():
    db = sqlite3.connect(settings.database_path, timeout=15)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA foreign_keys=ON")
        yield db
        db.commit()
    finally:
        db.close()


def add_reading(temperature, humidity, error=None):
    with connect() as db:
        session_id = active_fermentation_id(db)
        db.execute("INSERT INTO readings(captured_at,temperature_c,humidity_rh,sensor_ok,error,fermentation_id) VALUES(?,?,?,?,?,?)",
                   (utc_now(), temperature, humidity, int(error is None), error, session_id))


def add_photo(filename, error=None, analysis=None):
    analysis = analysis or {}
    with connect() as db:
        session_id = active_fermentation_id(db)
        db.execute("""INSERT INTO photos(captured_at,filename,growth_score,growth_detected,
                   analysis_json,camera_ok,error,fermentation_id) VALUES(?,?,?,?,?,?,?,?)""",
                   (utc_now(), filename, analysis.get("growth_score"), analysis.get("growth_detected"),
                    analysis.get("analysis_json"), int(error is None), error, session_id))


def active_fermentation_id(db=None):
    if db is not None:
        row = db.execute("SELECT id FROM fermentations WHERE ended_at IS NULL ORDER BY started_at DESC LIMIT 1").fetchone()
        return row[0] if row else None
    with connect() as connection:
        return active_fermentation_id(connection)


def start_fermentation(fields):
    with connect() as db:
        if active_fermentation_id(db) is not None:
            raise ValueError("Ja hi ha una fermentació activa")
        started_at = utc_now()
        cursor = db.execute("""INSERT INTO fermentations(
            started_at,starter_mass_g,flour_g,water_g,flour_type,hydration_pct,
            initial_ph,initial_dough_temp_c,target_fermenter_temp_c,notes,camera_enabled
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?)""", (
            started_at, fields.get("starter_mass_g"), fields.get("flour_g"), fields.get("water_g"),
            fields.get("flour_type"), fields.get("hydration_pct"), fields.get("initial_ph"),
            fields.get("initial_dough_temp_c"), fields.get("target_fermenter_temp_c"), fields.get("notes"),
            int(bool(fields.get("camera_enabled", True)))))
        db.execute("INSERT INTO events(fermentation_id,occurred_at,event_type,details) VALUES(?,?,?,?)",
                   (cursor.lastrowid, started_at, "fermentation_start", "Inici de fermentació"))
        result = dict(db.execute("SELECT * FROM fermentations WHERE id=?", (cursor.lastrowid,)).fetchone())
    try:
        from .push import enqueue
        enqueue("fermentation", "Fermentació iniciada", "S’ha iniciat una fermentació nova.", f"fermentation-start:{result['id']}")
    except Exception:
        pass
    return result


def update_fermentation_period(fermentation_id, started_at, ended_at):
    """Adjust a completed fermentation's effective window, retaining an audit trail."""
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM fermentations WHERE id=?", (fermentation_id,)).fetchone()
        if not row:
            raise LookupError("Fermentació no trobada")
        if not row["ended_at"]:
            raise ValueError("No es pot retallar una fermentació activa")
        old_start, old_end = row["started_at"], row["ended_at"]
        db.execute("INSERT INTO fermentation_period_edits(fermentation_id,edited_at,previous_started_at,previous_ended_at,new_started_at,new_ended_at) VALUES(?,?,?,?,?,?)",
                   (fermentation_id, utc_now(), old_start, old_end, started_at, ended_at))
        db.execute("UPDATE fermentations SET started_at=?,ended_at=? WHERE id=?",
                   (started_at, ended_at, fermentation_id))
        db.execute("UPDATE events SET occurred_at=? WHERE fermentation_id=? AND event_type='fermentation_start' AND occurred_at=?",
                   (started_at, fermentation_id, old_start))
        db.execute("UPDATE events SET occurred_at=? WHERE fermentation_id=? AND event_type='fermentation_end' AND occurred_at=?",
                   (ended_at, fermentation_id, old_end))
        return dict(db.execute("SELECT * FROM fermentations WHERE id=?", (fermentation_id,)).fetchone())


def end_fermentation(fermentation_id):
    with connect() as db:
        ended_at = utc_now()
        updated = db.execute("UPDATE fermentations SET ended_at=? WHERE id=? AND ended_at IS NULL",
                             (ended_at, fermentation_id))
        if updated.rowcount:
            db.execute("INSERT INTO events(fermentation_id,occurred_at,event_type,details) VALUES(?,?,?,?)",
                       (fermentation_id, ended_at, "fermentation_end", "Final de fermentació"))
        row = db.execute("SELECT * FROM fermentations WHERE id=?", (fermentation_id,)).fetchone()
        result = dict(row) if row else None
    if result and result.get("ended_at") == ended_at:
        # Notification enqueueing performs another SQLite write. Keep it outside
        # the user's completion request so database contention cannot delay the
        # committed session close; the normal outbox worker still delivers it.
        threading.Thread(target=_enqueue_fermentation_end, args=(fermentation_id,),
                         name="fermentation-end-notification", daemon=True).start()
    return result


def _enqueue_fermentation_end(fermentation_id):
    try:
        from .push import enqueue
        enqueue("fermentation", "Fermentació finalitzada",
                f"La fermentació #{fermentation_id} ha finalitzat.",
                f"fermentation-end:{fermentation_id}")
    except Exception:
        pass


def add_event(fields):
    with connect() as db:
        fermentation_id = fields.get("fermentation_id") or active_fermentation_id(db)
        cursor = db.execute("""INSERT INTO events(
            fermentation_id,occurred_at,event_type,starter_mass_g,flour_g,water_g,flour_type,
            hydration_pct,ph,dough_temp_c,target_temp_c,details
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)""", (
            fermentation_id, utc_now(), fields["event_type"], fields.get("starter_mass_g"),
            fields.get("flour_g"), fields.get("water_g"), fields.get("flour_type"),
            fields.get("hydration_pct"), fields.get("ph"), fields.get("dough_temp_c"),
            fields.get("target_temp_c"), fields.get("details")))
        result = dict(db.execute("SELECT * FROM events WHERE id=?", (cursor.lastrowid,)).fetchone())
    if result["event_type"] == "refresh":
        try:
            from .push import enqueue
            enqueue("fermentation", "Refresc registrat", "S’ha registrat un refresc de la massa mare.", f"refresh:{result['id']}")
        except Exception:
            pass
    return result


def growth_config():
    with connect() as db:
        rows = {row["key"]: row["value"] for row in db.execute("SELECT key,value FROM growth_settings")}
    try:
        roi = json.loads(rows.get("roi", ""))
    except (TypeError, ValueError):
        roi = None
    try:
        baseline = json.loads(rows.get("baseline", ""))
    except (TypeError, ValueError):
        baseline = None
    if not isinstance(roi, dict) or set(("x0", "y0", "x1", "y1")) - roi.keys():
        roi = dict(DEFAULT_ROI)
    try:
        calibration = json.loads(rows.get("calibration", ""))
    except (TypeError, ValueError):
        calibration = None
    return {"roi": roi, "baseline": baseline if isinstance(baseline, dict) else None,
            "calibration": calibration if isinstance(calibration, dict) else None}


def save_growth_calibration(calibration):
    """Persist normalized vessel/reference guides without changing source photos."""
    with connect() as db:
        db.execute("INSERT INTO growth_settings(key,value) VALUES('calibration',?) "
                   "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                   (json.dumps(calibration, separators=(",", ":")),))


def clear_growth_calibration():
    with connect() as db:
        db.execute("DELETE FROM growth_settings WHERE key='calibration'")


def save_growth_roi(roi):
    with connect() as db:
        db.execute("INSERT INTO growth_settings(key,value) VALUES('roi',?) "
                   "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (json.dumps(roi),))
        # A reference measured in a different image region is not comparable.
        db.execute("DELETE FROM growth_settings WHERE key='baseline'")


def set_growth_baseline(height_ratio, captured_at):
    baseline = {"height_ratio": height_ratio, "captured_at": captured_at}
    with connect() as db:
        db.execute("INSERT INTO growth_settings(key,value) VALUES('baseline',?) "
                   "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (json.dumps(baseline),))
    return baseline


def latest_analyzed_photo():
    with connect() as db:
        row = db.execute("""SELECT * FROM photos WHERE camera_ok=1 AND analysis_json IS NOT NULL
                          ORDER BY captured_at DESC LIMIT 1""").fetchone()
    return dict(row) if row else None


def update_photo_analysis(photo_id, analysis):
    with connect() as db:
        db.execute("UPDATE photos SET growth_score=?,growth_detected=?,analysis_json=? WHERE id=?",
                   (analysis.get("growth_score"), analysis.get("growth_detected"),
                    analysis.get("analysis_json"), photo_id))


def recent_readings(hours=24):
    with connect() as db:
        return [dict(row) for row in db.execute(
            "SELECT * FROM readings WHERE captured_at >= datetime('now', ?) ORDER BY captured_at",
            (f"-{int(hours)} hours",))]


def recent_photos(limit=48):
    with connect() as db:
        return [dict(row) for row in db.execute(
            "SELECT * FROM photos ORDER BY captured_at DESC LIMIT ?", (int(limit),))]


def photos_in_range(start=None, end=None, limit=3000):
    clauses, params = [], []
    if start:
        clauses.append("captured_at >= ?"); params.append(start)
    if end:
        clauses.append("captured_at <= ?"); params.append(end)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    with connect() as db:
        rows = db.execute(f"SELECT * FROM photos{where} ORDER BY captured_at DESC,id DESC LIMIT ?",
                          (*params, int(limit))).fetchall()
    return [dict(row) for row in reversed(rows)]


def growth_history(limit=500):
    with connect() as db:
        return [dict(row) for row in db.execute(
            """SELECT id,captured_at,filename,growth_score,growth_detected,analysis_json
               FROM photos
               ORDER BY captured_at DESC LIMIT ?""", (int(limit),))]


def latest_state():
    with connect() as db:
        reading = db.execute("SELECT * FROM readings ORDER BY captured_at DESC LIMIT 1").fetchone()
        photo = db.execute("SELECT * FROM photos ORDER BY captured_at DESC LIMIT 1").fetchone()
    return {"reading": dict(reading) if reading else None, "photo": dict(photo) if photo else None}
