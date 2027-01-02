import os
import json
import sqlite3
import tempfile
import threading
import hmac
import logging
import math
from datetime import datetime, timedelta, timezone
from collections import deque
import time
from pathlib import Path
from io import BytesIO
from functools import wraps

from flask import Flask, abort, jsonify, redirect, render_template, request, send_file, send_from_directory, session, url_for

from .config import settings, validate_settings
from .database import (growth_config, growth_history, init_db, latest_analyzed_photo,
                       monitoring_state, set_monitoring_active,
                       latest_state, recent_photos, recent_readings, save_growth_roi,
                       photos_in_range, save_growth_calibration, clear_growth_calibration,
                       set_growth_baseline, update_photo_analysis, active_fermentation_id,
                       add_event, end_fermentation, start_fermentation, update_fermentation_period)
from .devices import capture_photo
from .exporting import build_session_zip, get_observation_session, list_observation_sessions
from .growth_detection import analyze_image, growth_from_surface
from .scheduler import start_workers
from .fermenter import (get_state as get_fermenter_state, history as fermenter_history,
                        update_settings as update_fermenter_settings,
                        start_timed_test as start_fermenter_test, stop_timed_test as stop_fermenter_test)
from .resources import resource_snapshot
from . import push
from . import archiving
from . import probe

APP_VERSION = "0.19.0"
log = logging.getLogger(__name__)
_api_rate_lock = threading.Lock()
_api_rate_windows = {}


def create_app(start_background=False):
    validate_settings()
    init_db()
    archiving.recover_staging(settings.database_path, settings.photo_dir)
    app = Flask(__name__)
    app.secret_key = settings.app_secret_key
    app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax",
                      SESSION_COOKIE_SECURE=settings.session_cookie_secure, MAX_CONTENT_LENGTH=1024 * 1024)
    app.extensions["workers_stop"] = start_workers() if start_background else threading.Event()

    @app.after_request
    def log_api_access(response):
        if request.path.startswith("/api/v1/"):
            log.info("scoped_api method=%s path=%s status=%s remote=%s",
                     request.method, request.path, response.status_code, request.remote_addr or "unknown")
            response.headers["Cache-Control"] = "no-store"
        if request.path == "/api/growth/sequence":
            response.headers["Cache-Control"] = "no-store"
        if request.path.startswith("/api/probe"):
            response.headers["Cache-Control"] = "no-store"
        return response

    def login_required(fn):
        @wraps(fn)
        def wrapped(*args, **kwargs):
            if not session.get("authenticated"):
                if request.path.startswith("/api/"):
                    return jsonify({"error": "cal iniciar sessió"}), 401
                return redirect(url_for("login", next=request.path))
            return fn(*args, **kwargs)
        return wrapped

    def readonly_api_required(fn):
        return scoped_api_required("readonly_api_token", "consulta", fn)

    def scoped_api_required(setting_name, scope, fn=None):
        if fn is None:
            return lambda actual_fn: scoped_api_required(setting_name, scope, actual_fn)
        @wraps(fn)
        def wrapped(*args, **kwargs):
            token = getattr(settings, setting_name, "")
            supplied = request.headers.get("Authorization", "")
            if not token or not supplied.startswith("Bearer ") or not hmac.compare_digest(supplied[7:], token):
                return jsonify({"error": f"credencial de {scope} invàlida o no configurada"}), 401
            now = time.monotonic(); key = request.remote_addr or "unknown"
            with _api_rate_lock:
                window = _api_rate_windows.setdefault(key, deque())
                while window and now - window[0] > 60:
                    window.popleft()
                if len(window) >= 120:
                    return jsonify({"error": "massa peticions; espera un minut"}), 429
                window.append(now)
                if len(_api_rate_windows) > 512:
                    for address in list(_api_rate_windows)[:128]:
                        _api_rate_windows.pop(address, None)
            return fn(*args, **kwargs)
        return wrapped

    def utc_bound(param):
        value = request.args.get(param)
        if value is None:
            return None
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            abort(400, description=f"{param} ha de ser una data ISO 8601")
        if parsed.tzinfo is None:
            abort(400, description=f"{param} ha d'incloure zona horària")
        return parsed.astimezone(timezone.utc).isoformat(timespec="seconds")

    def page_params():
        try:
            limit = int(request.args.get("limit", "200"))
            offset = int(request.args.get("offset", "0"))
        except ValueError:
            abort(400, description="limit i offset han de ser enters")
        if limit < 1 or limit > 1000 or offset < 0:
            abort(400, description="limit ha de ser 1..1000 i offset >= 0")
        return limit, offset

    def fermentation_filter():
        value = request.args.get("fermentation_id")
        if value is None:
            return None
        try:
            result = int(value)
        except ValueError:
            abort(400, description="fermentation_id ha de ser un enter")
        if result < 1:
            abort(400, description="fermentation_id ha de ser positiu")
        return result

    def paginated(rows, limit, offset):
        has_more = len(rows) > limit
        rows = rows[:limit]
        return {"items": rows, "limit": limit, "offset": offset,
                "next_offset": offset + limit if has_more else None}

    def query_range():
        start, end = utc_bound("start"), utc_bound("end")
        if start and end and end <= start:
            abort(400, description="end ha de ser posterior a start")
        return start, end

    def read_rows(sql, params):
        db = sqlite3.connect(Path(settings.database_path).resolve().as_uri() + "?mode=ro", uri=True, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            return [dict(row) for row in db.execute(sql, params)]
        finally:
            db.close()

    def add_range_clauses(column, start, end):
        clauses, params = [], []
        if start:
            clauses.append(f"{column} >= ?"); params.append(start)
        if end:
            clauses.append(f"{column} < ?"); params.append(end)
        return (" WHERE " + " AND ".join(clauses) if clauses else ""), params

    @app.get("/login")
    def login():
        return render_template("login.html", error=None, app_version=APP_VERSION)

    @app.post("/login")
    def login_post():
        username = request.form.get("username", "")
        password = request.form.get("password", "")
        if username == settings.auth_username and password == settings.auth_password:
            session.clear()
            session["authenticated"] = True
            destination = request.args.get("next", "/")
            if not destination.startswith("/") or destination.startswith("//"):
                destination = "/"
            return redirect(destination)
        return render_template("login.html", error="Usuari o contrasenya incorrectes", app_version=APP_VERSION), 401

    @app.post("/logout")
    def logout():
        session.clear()
        return redirect(url_for("login"))

    @app.get("/healthz")
    def healthz():
        return jsonify({"status": "ok"})

    @app.get("/manifest.webmanifest")
    def manifest():
        template = (Path(app.static_folder) / "manifest.webmanifest").read_text(encoding="utf-8")
        response = app.response_class(template.replace("__APP_VERSION__", APP_VERSION),
                                      mimetype="application/manifest+json")
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        return response

    @app.get("/service-worker.js")
    def service_worker():
        template = (Path(app.static_folder) / "service-worker.js").read_text(encoding="utf-8")
        response = app.response_class(template.replace("__APP_VERSION__", APP_VERSION),
                                      mimetype="application/javascript")
        response.headers["Service-Worker-Allowed"] = "/"
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        return response

    @app.get("/")
    @login_required
    def dashboard():
        return render_template("dashboard.html", app_version=APP_VERSION,
                               sensor_interval_seconds=settings.sensor_interval_seconds,
                               photo_interval_seconds=settings.photo_interval_seconds)

    @app.get("/api/state")
    @login_required
    def state():
        return jsonify(latest_state())

    @app.get("/api/monitoring")
    @login_required
    def monitoring():
        return jsonify(monitoring_state())

    @app.get("/api/resources")
    @login_required
    def resources():
        return jsonify(resource_snapshot(settings.database_path, settings.photo_dir, settings.data_dir))

    @app.get("/api/push")
    @login_required
    def push_state():
        result = push.state()
        result["public_key"] = settings.webpush_vapid_public_key or None
        return jsonify(result)

    @app.post("/api/push/subscriptions")
    @login_required
    def push_subscribe():
        payload = request.get_json(silent=True)
        try:
            return jsonify(push.save_subscription(payload)), 201
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.delete("/api/push/subscriptions")
    @login_required
    def push_unsubscribe():
        payload = request.get_json(silent=True)
        try:
            return jsonify(push.remove_subscription(payload.get("endpoint") if isinstance(payload, dict) else None))
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.put("/api/push/preferences")
    @login_required
    def push_preferences():
        try:
            return jsonify(push.update_preferences(request.get_json(silent=True)))
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.post("/api/push/test")
    @login_required
    def push_test():
        payload = request.get_json(silent=True) or {}
        try:
            return jsonify(push.send_test(payload.get("endpoint")))
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        except RuntimeError as exc:
            return jsonify({"error": str(exc)}), 503

    @app.post("/api/monitoring")
    @login_required
    def set_monitoring():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or not isinstance(payload.get("active"), bool):
            abort(400)
        return jsonify(set_monitoring_active(payload["active"]))

    @app.get("/api/fermenter")
    @login_required
    def fermenter_state():
        return jsonify(get_fermenter_state())

    @app.get("/api/fermenter/history")
    @login_required
    def fermenter_history_api():
        try:
            hours = min(24 * 30, max(1, int(request.args.get("hours", "24"))))
        except ValueError:
            abort(400)
        return jsonify(fermenter_history(hours))

    @app.post("/api/fermenter")
    @login_required
    def set_fermenter():
        payload = request.get_json(silent=True)
        try:
            return jsonify(update_fermenter_settings(payload))
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.post("/api/fermenter/test")
    @login_required
    def start_fermenter_test_route():
        payload = request.get_json(silent=True)
        try:
            if (not isinstance(payload, dict) or isinstance(payload.get("duration_seconds"), bool)
                    or not isinstance(payload.get("duration_seconds"), int)):
                raise ValueError("Indica una durada vàlida")
            return jsonify(start_fermenter_test(payload["duration_seconds"])), 202
        except (ValueError, TypeError) as exc:
            return jsonify({"error": str(exc)}), 400

    @app.post("/api/fermenter/test/stop")
    @login_required
    def stop_fermenter_test_route():
        try:
            return jsonify(stop_fermenter_test()), 200
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.get("/api/readings")
    @login_required
    def readings():
        start, end = query_range()
        if start or end:
            clause, params = add_range_clauses("captured_at", start, end)
            fermentation_id = fermentation_filter()
            if fermentation_id is not None:
                clause += (" AND " if clause else " WHERE ") + "fermentation_id=?"
                params.append(fermentation_id)
            return jsonify(read_rows(f"SELECT * FROM readings{clause} ORDER BY captured_at,id", params))
        try:
            hours = min(24 * 30, max(1, int(request.args.get("hours", "24"))))
        except ValueError:
            abort(400)
        return jsonify(recent_readings(hours))

    @app.get("/api/probe")
    @login_required
    def probe_status():
        response = jsonify(probe.status())
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.post("/api/probe")
    @login_required
    def probe_config():
        try:
            return jsonify(probe.update_config(request.get_json(silent=True)))
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.get("/api/probe/readings")
    @login_required
    def probe_readings():
        start, end = query_range()
        fermentation_id = fermentation_filter()
        if start or end:
            clause, params = add_range_clauses("captured_at", start, end)
            if fermentation_id is not None:
                clause += (" AND " if clause else " WHERE ") + "fermentation_id=?"
                params.append(fermentation_id)
            return jsonify(read_rows(f"SELECT * FROM dough_probe_readings{clause} ORDER BY captured_at,id", params))
        try:
            hours = int(request.args.get("hours", "24"))
            if not 1 <= hours <= 720:
                raise ValueError()
        except ValueError:
            return jsonify({"error": "hours ha de ser entre 1 i 720"}), 400
        return jsonify(probe.readings(hours, fermentation_id))

    @app.get("/api/photos")
    @login_required
    def photos():
        limit = request.args.get("limit", default=3000, type=int)
        if limit is None:
            abort(400)
        start, end = request.args.get("start"), request.args.get("end")
        if bool(start) != bool(end):
            abort(400, description="start i end són obligatoris conjuntament")
        if start and end:
            try:
                if datetime.fromisoformat(start.replace("Z", "+00:00")) > datetime.fromisoformat(end.replace("Z", "+00:00")):
                    abort(400)
            except ValueError:
                abort(400)
        rows = photos_in_range(start, end, min(10000, max(1, limit)))
        return jsonify(rows)

    def observation_session_or_404(session_id):
        item = get_observation_session(settings.database_path, session_id)
        if item is None:
            abort(404)
        return item

    @app.get("/api/sessions")
    @login_required
    def sessions():
        result = list_observation_sessions(settings.database_path)
        db = sqlite3.connect(f"file:{settings.database_path}?mode=ro", uri=True, timeout=15)
        try:
            for item in result:
                start, end = item["start"], item["end_exclusive"]
                item["counts"] = {
                    "readings": db.execute("SELECT count(*) FROM readings WHERE captured_at >= ? AND captured_at < ?", (start, end)).fetchone()[0],
                    "photos": db.execute("SELECT count(*) FROM photos WHERE captured_at >= ? AND captured_at < ?", (start, end)).fetchone()[0],
                }
        finally:
            db.close()
        return jsonify({"sessions": result, "session_detection": "inferred from observation gaps; the database does not record fermentation session start/stop events"})

    @app.get("/api/sessions/<session_id>/readings")
    @login_required
    def session_readings(session_id):
        item = observation_session_or_404(session_id)
        db = sqlite3.connect(f"file:{settings.database_path}?mode=ro", uri=True, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            rows = [dict(row) for row in db.execute(
                "SELECT * FROM readings WHERE captured_at >= ? AND captured_at < ? ORDER BY captured_at, id",
                (item["start"], item["end_exclusive"]))]
        finally:
            db.close()
        return jsonify(rows)

    @app.get("/api/sessions/<session_id>/photos")
    @login_required
    def session_photos(session_id):
        item = observation_session_or_404(session_id)
        db = sqlite3.connect(f"file:{settings.database_path}?mode=ro", uri=True, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            rows = [dict(row) for row in db.execute(
                "SELECT * FROM photos WHERE captured_at >= ? AND captured_at < ? ORDER BY captured_at, id",
                (item["start"], item["end_exclusive"]))]
        finally:
            db.close()
        for row in rows:
            row["photo_url"] = f"/photos/{row['filename']}" if row.get("filename") and row.get("camera_ok") else None
        return jsonify(rows)

    @app.get("/api/sessions/<session_id>/export")
    @login_required
    def session_export(session_id):
        item = observation_session_or_404(session_id)
        archive, _metadata = build_session_zip(
            settings.database_path, settings.photo_dir, item["start"], item["end_exclusive"],
            app_version=APP_VERSION, timezone_name="Europe/Madrid",
            sensor_interval_seconds=settings.sensor_interval_seconds,
            photo_interval_seconds=settings.photo_interval_seconds,
            supplied_session_id=session_id)
        response = send_file(archive, mimetype="application/zip", as_attachment=True,
                             download_name=f"panettone_lab_{session_id}.zip", max_age=0)
        response.headers["Cache-Control"] = "no-store"
        return response

    def optional_number(payload, key, minimum=None, maximum=None):
        value = payload.get(key)
        if value in (None, ""):
            return None
        if isinstance(value, bool):
            abort(400, description=f"{key} ha de ser numèric")
        try:
            number = float(value)
        except (TypeError, ValueError):
            abort(400, description=f"{key} ha de ser numèric")
        if not math.isfinite(number):
            abort(400, description=f"{key} ha de ser finit")
        if minimum is not None and number < minimum or maximum is not None and number > maximum:
            abort(400, description=f"{key} fora de rang")
        return number

    @app.get("/api/fermentations")
    @login_required
    def web_fermentations():
        rows = read_rows("SELECT * FROM fermentations ORDER BY started_at DESC LIMIT 100", ())
        # Event rows are part of the existing session summary contract and power
        # dashboard details. The expensive part is walking all photo files to
        # calculate storage; defer that scan until the history view asks for it.
        for row in rows:
            row["events"] = read_rows(
                "SELECT * FROM events WHERE fermentation_id=? ORDER BY occurred_at,id", (row["id"],))
        if request.args.get("details") == "1":
            storage = {item["id"]: item for item in archiving.session_storage(settings.database_path, settings.photo_dir)}
            for row in rows:
                row["storage"] = storage.get(row["id"])
        return jsonify({"items": rows, "active": next((row for row in rows if row["ended_at"] is None), None)})

    @app.get("/api/fermentations/<int:fermentation_id>/archive-preview")
    @login_required
    def web_archive_preview(fermentation_id):
        interval = request.args.get("sample_minutes", default=30, type=int)
        try:
            return jsonify(archiving.preview(settings.database_path, settings.photo_dir,
                                             fermentation_id, interval))
        except LookupError as exc:
            return jsonify({"error": str(exc)}), 404
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.post("/api/fermentations/<int:fermentation_id>/photos/<int:photo_id>/important")
    @login_required
    def web_photo_important(fermentation_id, photo_id):
        payload = request.get_json(silent=True)
        try:
            return jsonify(archiving.mark_important(settings.database_path, fermentation_id,
                                                    photo_id, payload.get("important") if isinstance(payload, dict) else None))
        except LookupError as exc:
            return jsonify({"error": str(exc)}), 404
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.post("/api/fermentations/<int:fermentation_id>/archive")
    @login_required
    def web_archive_fermentation(fermentation_id):
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return jsonify({"error": "Falten les dades de confirmació"}), 400
        try:
            result = archiving.archive(settings.database_path, settings.photo_dir, settings.data_dir,
                fermentation_id, payload.get("sample_minutes"), payload.get("keep_photo_ids"),
                payload.get("confirmed_export_download"))
            return jsonify(result), 201
        except LookupError as exc:
            return jsonify({"error": str(exc)}), 404
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        except Exception as exc:
            log.exception("Arxivament de fermentació fallit")
            return jsonify({"error": f"No s’ha completat l’arxivament: {type(exc).__name__}"}), 500

    @app.get("/api/fermentations/<int:fermentation_id>/archive")
    @login_required
    def web_download_fermentation_archive(fermentation_id):
        row = next(iter(read_rows("SELECT archive_filename FROM fermentations WHERE id=? AND archived_at IS NOT NULL", (fermentation_id,))), None)
        if not row or not row["archive_filename"]:
            return jsonify({"error": "No hi ha cap ZIP d’arxivament disponible"}), 404
        archive_path = (Path(settings.data_dir) / "archives" / Path(row["archive_filename"]).name).resolve()
        if archive_path.parent != (Path(settings.data_dir) / "archives").resolve() or not archive_path.is_file():
            return jsonify({"error": "No s’ha trobat el ZIP d’arxivament"}), 404
        return send_file(archive_path, mimetype="application/zip", as_attachment=True,
                         download_name=archive_path.name, max_age=0)

    @app.post("/api/fermentations/<int:fermentation_id>/archive/remove")
    @login_required
    def web_remove_fermentation_archive(fermentation_id):
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or payload.get("confirmed_download") is not True:
            return jsonify({"error": "Confirma que has descarregat i comprovat el ZIP abans d’eliminar-ne la còpia local"}), 400
        with sqlite3.connect(settings.database_path, timeout=10) as db:
            row = db.execute("SELECT archive_filename FROM fermentations WHERE id=? AND archived_at IS NOT NULL", (fermentation_id,)).fetchone()
            if not row or not row[0]:
                return jsonify({"error": "No hi ha cap ZIP local"}), 404
            path = (Path(settings.data_dir) / "archives" / Path(row[0]).name).resolve()
            if path.parent != (Path(settings.data_dir) / "archives").resolve() or not path.is_file():
                return jsonify({"error": "No s’ha trobat el ZIP local"}), 404
            path.unlink()
            db.execute("UPDATE fermentations SET archive_filename=NULL WHERE id=?", (fermentation_id,))
        return jsonify({"removed": True})

    @app.get("/api/fermentations/<int:fermentation_id>/export")
    @login_required
    def web_fermentation_export(fermentation_id):
        rows = read_rows("SELECT * FROM fermentations WHERE id=?", (fermentation_id,))
        if not rows:
            return jsonify({"error": "fermentació no trobada"}), 404
        item = rows[0]
        end = item["ended_at"] or datetime.now(timezone.utc).isoformat(timespec="seconds")
        started = datetime.fromisoformat(item["started_at"].replace("Z", "+00:00"))
        finished = datetime.fromisoformat(end.replace("Z", "+00:00"))
        if finished <= started:
            end = (started + timedelta(seconds=1)).isoformat(timespec="seconds")
        archive, _ = build_session_zip(
            settings.database_path, settings.photo_dir, item["started_at"], end,
            app_version=APP_VERSION, timezone_name="Europe/Madrid",
            sensor_interval_seconds=settings.sensor_interval_seconds,
            photo_interval_seconds=settings.photo_interval_seconds,
            supplied_session_id=f"fermentation-{fermentation_id}")
        response = send_file(archive, mimetype="application/zip", as_attachment=True,
                             download_name=f"panettone_lab_fermentacio_{fermentation_id}.zip", max_age=0)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.post("/api/fermentations")
    @login_required
    def web_start_fermentation():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            abort(400)
        fields = {
            "starter_mass_g": optional_number(payload, "starter_mass_g", 0, 100000),
            "flour_g": optional_number(payload, "flour_g", 0, 100000),
            "water_g": optional_number(payload, "water_g", 0, 100000),
            "flour_type": str(payload.get("flour_type", ""))[:120] or None,
            "hydration_pct": optional_number(payload, "hydration_pct", 0, 500),
            "initial_ph": optional_number(payload, "initial_ph", 0, 14),
            "initial_dough_temp_c": optional_number(payload, "initial_dough_temp_c", -20, 100),
            "target_fermenter_temp_c": optional_number(payload, "target_fermenter_temp_c", -20, 100),
            "notes": str(payload.get("notes", ""))[:2000] or None,
            "camera_enabled": payload.get("camera_enabled", True),
        }
        if not isinstance(fields["camera_enabled"], bool):
            abort(400, description="camera_enabled ha de ser booleà")
        try:
            result = start_fermentation(fields)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 409
        set_monitoring_active(True)
        log.info("mcp_action action=start_fermentation fermentation_id=%s result=created", result["id"])
        return jsonify(result), 201

    def parse_period_value(value, field):
        try:
            parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        except (TypeError, ValueError):
            abort(400, description=f"{field} ha de ser una data ISO vàlida")
        if parsed.tzinfo is None:
            abort(400, description=f"{field} ha d’incloure zona horària")
        return parsed.astimezone(timezone.utc).isoformat(timespec="seconds")

    @app.get("/api/fermentations/<int:fermentation_id>/period-preview")
    @login_required
    def web_fermentation_period_preview(fermentation_id):
        row = next(iter(read_rows("SELECT * FROM fermentations WHERE id=?", (fermentation_id,))), None)
        if not row:
            return jsonify({"error": "Fermentació no trobada"}), 404
        if not row["ended_at"]:
            return jsonify({"error": "No es pot ajustar una fermentació activa"}), 400
        start = parse_period_value(request.args.get("start"), "start")
        end = parse_period_value(request.args.get("end"), "end")
        if start >= end:
            return jsonify({"error": "El final ha de ser posterior a l’inici"}), 400
        db = sqlite3.connect(f"file:{settings.database_path}?mode=ro", uri=True, timeout=15)
        try:
            photo_rows = db.execute("SELECT filename FROM photos WHERE fermentation_id=? AND (captured_at<? OR captured_at>?)", (fermentation_id, start, end)).fetchall()
            reading_rows = db.execute("SELECT count(*) FROM readings WHERE fermentation_id=? AND (captured_at<? OR captured_at>?)", (fermentation_id, start, end)).fetchone()[0]
            bytes_estimate = 0
            photo_root = Path(settings.photo_dir).resolve()
            for (filename,) in photo_rows:
                if filename:
                    path = (photo_root / Path(filename).name).resolve()
                    if path.parent == photo_root and path.is_file():
                        bytes_estimate += path.stat().st_size
        finally:
            db.close()
        old_start = datetime.fromisoformat(row["started_at"].replace("Z", "+00:00"))
        old_end = datetime.fromisoformat(row["ended_at"].replace("Z", "+00:00"))
        new_start, new_end = datetime.fromisoformat(start), datetime.fromisoformat(end)
        return jsonify({"fermentation_id": fermentation_id, "start": start, "end": end,
                        "duration_original_seconds": int((old_end-old_start).total_seconds()),
                        "duration_new_seconds": int((new_end-new_start).total_seconds()),
                        "photos_affected": len(photo_rows), "readings_affected": reading_rows,
                        "recoverable_bytes_estimate": bytes_estimate})

    @app.post("/api/fermentations/<int:fermentation_id>/period")
    @login_required
    def web_adjust_fermentation_period(fermentation_id):
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            abort(400)
        start = parse_period_value(payload.get("start"), "start")
        end = parse_period_value(payload.get("end"), "end")
        if start >= end:
            return jsonify({"error": "El final ha de ser posterior a l’inici"}), 400
        try:
            return jsonify(update_fermentation_period(fermentation_id, start, end))
        except LookupError as exc:
            return jsonify({"error": str(exc)}), 404
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.post("/api/fermentations/<int:fermentation_id>/end")
    @login_required
    def web_end_fermentation(fermentation_id):
        result = end_fermentation(fermentation_id)
        return (jsonify(result), 200) if result else (jsonify({"error": "fermentació no trobada"}), 404)

    @app.post("/api/events")
    @login_required
    def web_add_event():
        payload = request.get_json(silent=True)
        allowed_types = {"refresh", "ph_measurement", "dough_temperature", "fridge_in", "fridge_out",
                         "target_temperature", "manual_note", "incident"}
        if not isinstance(payload, dict) or payload.get("event_type") not in allowed_types:
            abort(400, description="event_type no vàlid")
        fermentation_id = payload.get("fermentation_id") or active_fermentation_id()
        if fermentation_id is not None:
            try:
                fermentation_id = int(fermentation_id)
            except (TypeError, ValueError):
                abort(400)
            if not read_rows("SELECT id FROM fermentations WHERE id=?", (fermentation_id,)):
                abort(404, description="fermentació no trobada")
        fields = {
            "fermentation_id": fermentation_id,
            "event_type": payload["event_type"],
            "starter_mass_g": optional_number(payload, "starter_mass_g", 0, 100000),
            "flour_g": optional_number(payload, "flour_g", 0, 100000),
            "water_g": optional_number(payload, "water_g", 0, 100000),
            "flour_type": str(payload.get("flour_type", ""))[:120] or None,
            "hydration_pct": optional_number(payload, "hydration_pct", 0, 500),
            "ph": optional_number(payload, "ph", 0, 14),
            "dough_temp_c": optional_number(payload, "dough_temp_c", -20, 100),
            "target_temp_c": optional_number(payload, "target_temp_c", -20, 100),
            "details": str(payload.get("details", ""))[:2000] or None,
        }
        return jsonify(add_event(fields)), 201

    # Scoped bearer-token API. Read, fermentation-write, and thermal-simulation
    # credentials are intentionally independent; simulation never contacts Shelly.
    @app.get("/api/v1/status")
    @readonly_api_required
    def v1_status():
        db = sqlite3.connect(Path(settings.database_path).resolve().as_uri() + "?mode=ro", uri=True, timeout=15)
        try:
            session_id = active_fermentation_id(db)
            counts = {name: db.execute(f"SELECT count(*) FROM {name} WHERE fermentation_id=?", (session_id,)).fetchone()[0]
                      if session_id is not None else 0 for name in ("readings", "photos", "events", "dough_probe_readings")}
        finally:
            db.close()
        control = read_rows("SELECT active,changed_at FROM monitoring_control WHERE id=1", ())
        latest = {"reading": next(iter(read_rows("SELECT * FROM readings ORDER BY captured_at DESC,id DESC LIMIT 1", ())), None),
                  "photo": next(iter(read_rows("SELECT * FROM photos ORDER BY captured_at DESC,id DESC LIMIT 1", ())), None)}
        return jsonify({"application_version": APP_VERSION, "monitoring": {"active": bool(control[0]["active"]), "changed_at": control[0]["changed_at"]} if control else {"active": False, "changed_at": None},
                        "capture_intervals_seconds": {"readings": settings.sensor_interval_seconds,
                                                       "photos": settings.photo_interval_seconds},
                        "latest": latest, "dough_probe": probe.status(), "active_fermentation_id": session_id,
                        "active_fermentation_counts": counts})

    @app.get("/api/v1/readings")
    @readonly_api_required
    def v1_readings():
        start, end = query_range(); limit, offset = page_params()
        clause, params = add_range_clauses("captured_at", start, end)
        fermentation_id = fermentation_filter()
        if fermentation_id is not None:
            clause += " AND" if clause else " WHERE"
            clause += " fermentation_id=?"; params.append(fermentation_id)
        rows = read_rows(f"SELECT * FROM readings{clause} ORDER BY captured_at,id LIMIT ? OFFSET ?", params + [limit + 1, offset])
        return jsonify(paginated(rows, limit, offset))

    @app.get("/api/v1/probe/readings")
    @readonly_api_required
    def v1_probe_readings():
        start, end = query_range(); limit, offset = page_params()
        clause, params = add_range_clauses("captured_at", start, end)
        fermentation_id = fermentation_filter()
        if fermentation_id is not None:
            clause += " AND" if clause else " WHERE"
            clause += " fermentation_id=?"; params.append(fermentation_id)
        rows = read_rows(f"SELECT * FROM dough_probe_readings{clause} ORDER BY captured_at,id LIMIT ? OFFSET ?",
                         params + [limit + 1, offset])
        return jsonify(paginated(rows, limit, offset))

    @app.get("/api/v1/photos")
    @readonly_api_required
    def v1_photos():
        start, end = query_range(); limit, offset = page_params()
        clause, params = add_range_clauses("captured_at", start, end)
        fermentation_id = fermentation_filter()
        if fermentation_id is not None:
            clause += " AND" if clause else " WHERE"
            clause += " fermentation_id=?"; params.append(fermentation_id)
        rows = read_rows(f"SELECT id,captured_at,filename,camera_ok,error,growth_score,growth_detected,analysis_json,fermentation_id FROM photos{clause} ORDER BY captured_at,id LIMIT ? OFFSET ?", params + [limit + 1, offset])
        page = paginated(rows, limit, offset)
        rows = page["items"]
        for row in rows:
            row["image_url"] = f"/api/v1/photos/{row['id']}/image" if row["camera_ok"] and row["filename"] else None
        page["items"] = rows
        return jsonify(page)

    def photo_by_id(photo_id):
        rows = read_rows("SELECT * FROM photos WHERE id=?", (photo_id,))
        if not rows:
            abort(404)
        return rows[0]

    @app.get("/api/v1/photos/<int:photo_id>")
    @readonly_api_required
    def v1_photo(photo_id):
        row = photo_by_id(photo_id)
        row["image_url"] = f"/api/v1/photos/{photo_id}/image" if row["camera_ok"] and row["filename"] else None
        return jsonify(row)

    @app.get("/api/v1/photos/<int:photo_id>/image")
    @readonly_api_required
    def v1_photo_image(photo_id):
        row = photo_by_id(photo_id)
        filename = row.get("filename") or ""
        if not row.get("camera_ok") or not filename or filename != os.path.basename(filename) or ".." in filename:
            abort(404)
        path = os.path.join(settings.photo_dir, filename)
        if not os.path.isfile(path):
            abort(404)
        return send_file(path, mimetype="image/jpeg", conditional=True, max_age=0)

    @app.get("/api/v1/events")
    @readonly_api_required
    def v1_events():
        start, end = query_range(); limit, offset = page_params()
        clause, params = add_range_clauses("occurred_at", start, end)
        fermentation_id = fermentation_filter()
        if fermentation_id is not None:
            clause += " AND" if clause else " WHERE"
            clause += " fermentation_id=?"; params.append(fermentation_id)
        rows = read_rows(f"SELECT * FROM events{clause} ORDER BY occurred_at,id LIMIT ? OFFSET ?", params + [limit + 1, offset])
        return jsonify(paginated(rows, limit, offset))

    @app.get("/api/v1/fermentations")
    @readonly_api_required
    def v1_fermentations():
        start, end = query_range(); limit, offset = page_params()
        clauses, params = [], []
        if start:
            clauses.append("started_at >= ?"); params.append(start)
        if end:
            clauses.append("started_at < ?"); params.append(end)
        clause = " WHERE " + " AND ".join(clauses) if clauses else ""
        rows = read_rows(f"SELECT * FROM fermentations{clause} ORDER BY started_at DESC,id DESC LIMIT ? OFFSET ?", params + [limit + 1, offset])
        return jsonify(paginated(rows, limit, offset))

    @app.get("/api/v1/fermentations/<int:fermentation_id>")
    @readonly_api_required
    def v1_fermentation(fermentation_id):
        rows = read_rows("SELECT * FROM fermentations WHERE id=?", (fermentation_id,))
        if not rows:
            abort(404)
        result = rows[0]
        result["counts"] = {"readings": read_rows("SELECT count(*) AS n FROM readings WHERE fermentation_id=?", (fermentation_id,))[0]["n"],
                             "dough_probe_readings": read_rows("SELECT count(*) AS n FROM dough_probe_readings WHERE fermentation_id=?", (fermentation_id,))[0]["n"],
                             "photos": read_rows("SELECT count(*) AS n FROM photos WHERE fermentation_id=?", (fermentation_id,))[0]["n"],
                             "events": read_rows("SELECT count(*) AS n FROM events WHERE fermentation_id=?", (fermentation_id,))[0]["n"]}
        result["events"] = read_rows("SELECT * FROM events WHERE fermentation_id=? ORDER BY occurred_at,id", (fermentation_id,))
        return jsonify(result)

    @app.get("/api/v1/export")
    @readonly_api_required
    def v1_export():
        start, end = query_range()
        if not start or not end:
            abort(400, description="start i end són obligatoris")
        archive, metadata = build_session_zip(
            settings.database_path, settings.photo_dir, start, end,
            app_version=APP_VERSION, timezone_name="Europe/Madrid",
            sensor_interval_seconds=settings.sensor_interval_seconds,
            photo_interval_seconds=settings.photo_interval_seconds,
            supplied_session_id=request.args.get("session_id"))
        response = send_file(archive, mimetype="application/zip", as_attachment=True,
                             download_name="panettone_export.zip", max_age=0)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Panettone-Readings"] = str(metadata["counts"]["reading_records"])
        response.headers["X-Panettone-Photos"] = str(metadata["counts"]["photo_files_exported"])
        return response

    @app.get("/api/v1/fermentations/<int:fermentation_id>/export")
    @readonly_api_required
    def v1_fermentation_export(fermentation_id):
        rows = read_rows("SELECT * FROM fermentations WHERE id=?", (fermentation_id,))
        if not rows:
            abort(404)
        item = rows[0]
        end = item["ended_at"] or datetime.now(timezone.utc).isoformat(timespec="seconds")
        started = datetime.fromisoformat(item["started_at"].replace("Z", "+00:00"))
        finished = datetime.fromisoformat(end.replace("Z", "+00:00"))
        if finished <= started:
            # Start and finish may fall in the same second; export ranges are end-exclusive.
            end = (started + timedelta(seconds=1)).isoformat(timespec="seconds")
        archive, metadata = build_session_zip(
            settings.database_path, settings.photo_dir, item["started_at"], end,
            app_version=APP_VERSION, timezone_name="Europe/Madrid",
            sensor_interval_seconds=settings.sensor_interval_seconds,
            photo_interval_seconds=settings.photo_interval_seconds,
            supplied_session_id=str(fermentation_id))
        response = send_file(archive, mimetype="application/zip", as_attachment=True,
                             download_name=f"panettone_fermentacio_{fermentation_id}.zip", max_age=0)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Panettone-Readings"] = str(metadata["counts"]["reading_records"])
        response.headers["X-Panettone-Photos"] = str(metadata["counts"]["photo_files_exported"])
        return response

    def confirmed_mutation(payload):
        if not isinstance(payload, dict) or payload.get("confirmed") is not True:
            return False
        return True

    @app.post("/api/v1/fermentations")
    @scoped_api_required("fermentation_write_api_token", "escriptura de fermentació")
    def v1_start_fermentation():
        payload = request.get_json(silent=True)
        if not confirmed_mutation(payload):
            return jsonify({"error": "cal confirmació explícita per iniciar la fermentació"}), 400
        fields = {
            "starter_mass_g": optional_number(payload, "starter_mass_g", 0, 100000),
            "flour_g": optional_number(payload, "flour_g", 0, 100000),
            "water_g": optional_number(payload, "water_g", 0, 100000),
            "flour_type": str(payload.get("flour_type", ""))[:120] or None,
            "hydration_pct": optional_number(payload, "hydration_pct", 0, 500),
            "initial_ph": optional_number(payload, "initial_ph", 0, 14),
            "initial_dough_temp_c": optional_number(payload, "initial_dough_temp_c", -20, 100),
            "target_fermenter_temp_c": optional_number(payload, "target_fermenter_temp_c", -20, 100),
            "notes": str(payload.get("notes", ""))[:2000] or None,
            "camera_enabled": payload.get("camera_enabled", True),
        }
        if not isinstance(fields["camera_enabled"], bool):
            return jsonify({"error": "camera_enabled ha de ser booleà"}), 400
        try:
            result = start_fermentation(fields)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 409
        set_monitoring_active(True)
        log.info("mcp_action action=start_fermentation fermentation_id=%s result=created", result["id"])
        return jsonify(result), 201

    @app.post("/api/v1/fermentations/<int:fermentation_id>/events")
    @scoped_api_required("fermentation_write_api_token", "escriptura de fermentació")
    def v1_add_fermentation_event(fermentation_id):
        payload = request.get_json(silent=True)
        if not confirmed_mutation(payload):
            return jsonify({"error": "cal confirmació explícita per afegir o modificar dades"}), 400
        event_type = payload.get("event_type") if isinstance(payload, dict) else None
        if event_type not in {"manual_note", "ph_measurement", "dough_temperature"}:
            return jsonify({"error": "event_type admès: manual_note, ph_measurement o dough_temperature"}), 400
        if not read_rows("SELECT id FROM fermentations WHERE id=?", (fermentation_id,)):
            return jsonify({"error": "fermentació no trobada"}), 404
        fields = {
            "fermentation_id": fermentation_id,
            "event_type": event_type,
            "ph": optional_number(payload, "ph", 0, 14),
            "dough_temp_c": optional_number(payload, "dough_temp_c", -20, 100),
            "details": str(payload.get("details", ""))[:2000] or None,
        }
        if event_type == "manual_note" and not fields["details"]:
            return jsonify({"error": "la nota no pot estar buida"}), 400
        if event_type == "ph_measurement" and fields["ph"] is None:
            return jsonify({"error": "cal indicar una mesura de pH vàlida"}), 400
        if event_type == "dough_temperature" and fields["dough_temp_c"] is None:
            return jsonify({"error": "cal indicar una temperatura de massa vàlida"}), 400
        result = add_event(fields)
        log.info("mcp_action action=add_event fermentation_id=%s event_id=%s type=%s result=created",
                 fermentation_id, result["id"], event_type)
        return jsonify(result), 201

    @app.post("/api/v1/fermentations/<int:fermentation_id>/end")
    @scoped_api_required("fermentation_write_api_token", "escriptura de fermentació")
    def v1_end_fermentation(fermentation_id):
        payload = request.get_json(silent=True)
        if not confirmed_mutation(payload):
            return jsonify({"error": "cal confirmació explícita per finalitzar la fermentació"}), 400
        result = end_fermentation(fermentation_id)
        if result:
            log.info("mcp_action action=finish_fermentation fermentation_id=%s result=finished_or_already_finished",
                     fermentation_id)
        return (jsonify(result), 200) if result else (jsonify({"error": "fermentació no trobada"}), 404)

    @app.get("/api/v1/control/simulation")
    @scoped_api_required("thermal_simulation_api_token", "simulació tèrmica")
    def v1_control_simulation_state():
        state = get_fermenter_state(history_limit=0)
        return jsonify({"simulation_only": True,
                        "real_control_enabled": state["real_output_control_enabled"],
                        "config": state["config"], "runtime": state["runtime"],
                        "schedule": state["schedule"],
                        "protection_flags_verified": False,
                        "physical_safety_verified": False})

    @app.post("/api/v1/control/simulation")
    @scoped_api_required("thermal_simulation_api_token", "simulació tèrmica")
    def v1_simulate_control_command():
        from .fermenter import decide_simulated_output
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict) or set(payload) - {"mode", "target_c", "manual_on", "confirmed"}:
            return jsonify({"accepted": False, "reason": "ordre invàlida"}), 400
        state = get_fermenter_state(history_limit=0)
        config, runtime = dict(state["config"]), dict(state["runtime"])
        if "mode" in payload:
            if payload["mode"] not in ("automatic", "manual", "stopped"):
                return jsonify({"accepted": False, "reason": "mode no vàlid"}), 400
            config["mode"] = payload["mode"]
        if "target_c" in payload:
            target = optional_number(payload, "target_c", 15, 30)
            if target is None:
                return jsonify({"accepted": False, "reason": "consigna fora del rang 15–30 °C"}), 400
            config["target_c"] = target
        if "manual_on" in payload:
            if not isinstance(payload["manual_on"], bool):
                return jsonify({"accepted": False, "reason": "manual_on ha de ser booleà"}), 400
            config["manual_on"] = payload["manual_on"]
            if payload["manual_on"]:
                config["mode"] = "manual"
        output, reason, lockout = decide_simulated_output(
            config, runtime, runtime.get("temperature_c"),
            bool(runtime.get("sensor_fresh")),
        )
        confirmed = payload.get("confirmed") is True
        if output and not confirmed:
            log.info("mcp_action action=simulate_heater result=rejected_confirmation_required")
            return jsonify({"accepted": False, "simulated_output": "on",
                            "reason": "l’ordre escalfaria: cal confirmació explícita",
                            "simulation_only": True, "real_output_sent": False}), 200
        return jsonify({"accepted": True, "simulated_output": "on" if output else "off",
                        "reason": reason, "lockout": lockout,
                        "simulation_only": True, "real_output_sent": False,
                        "temperature_c": runtime.get("temperature_c"),
                        "sensor_fresh": bool(runtime.get("sensor_fresh"))}), 200

    @app.get("/api/growth/sequence")
    @login_required
    def growth_sequence():
        from .growth_analysis import sequence
        fermentation_id=request.args.get('fermentation_id',type=int)
        reference_id=request.args.get('reference_id',type=int)
        if fermentation_id is None or ('reference_id' in request.args and reference_id is None):return jsonify(error='Cal seleccionar una fermentació i una referència vàlides.'),400
        try:return jsonify(sequence(fermentation_id,reference_id,enqueue=app.config.get("VISUAL_ANALYSIS_BACKGROUND",True)))
        except ValueError as error:return jsonify(error=str(error)),404

    @app.put("/api/growth/manual/<int:photo_id>")
    @login_required
    def set_manual_growth_surface(photo_id):
        payload=request.get_json(silent=True)
        if not isinstance(payload,dict):return jsonify(error='Falten les dades de la mesura.'),400
        fermentation_id=payload.get('fermentation_id')
        surface=payload.get('surface_y_ratio')
        if isinstance(fermentation_id,bool) or not isinstance(fermentation_id,int) or fermentation_id<1:
            return jsonify(error='Selecciona una fermentació vàlida.'),400
        try:
            from .growth_analysis import set_manual_measurement
            row=set_manual_measurement(fermentation_id,photo_id,surface)
            return jsonify({'manual_measurement':row}),200
        except LookupError as error:return jsonify(error=str(error)),404
        except ValueError as error:return jsonify(error=str(error)),400

    @app.delete("/api/growth/manual/<int:photo_id>")
    @login_required
    def delete_manual_growth_surface(photo_id):
        fermentation_id=request.args.get('fermentation_id',type=int)
        if not fermentation_id or fermentation_id<1:return jsonify(error='Selecciona una fermentació vàlida.'),400
        from .growth_analysis import remove_manual_measurement
        return jsonify({'removed':remove_manual_measurement(fermentation_id,photo_id)})

    @app.get("/api/growth")
    @login_required
    def growth():
        config = growth_config()
        photo_id = request.args.get("photo_id", type=int)
        if photo_id:
            matches = read_rows("SELECT * FROM photos WHERE id=? AND camera_ok=1", (photo_id,))
            photo = matches[0] if matches else None
        else:
            photo = latest_analyzed_photo()
        measurement = None
        if photo:
            try:
                measurement = json.loads(photo["analysis_json"] or "{}")
            except (TypeError, ValueError):
                measurement = None
        baseline = config["baseline"]
        calibration = config.get("calibration")
        change_points = None
        growth_percent = factor = None
        direction = "pendent"
        if measurement and measurement.get("valid") and photo:
            direction = "sense_referencia"
            if calibration and isinstance(measurement.get("surface_y_ratio"), (int, float)):
                result = growth_from_surface(calibration["bottom_y"],
                                             calibration["initial_surface_y"],
                                             measurement["surface_y_ratio"])
                if result:
                    factor = result["factor"]
                    growth_percent = result["percent"]
                    change_points = growth_percent
            elif baseline and isinstance(baseline.get("height_ratio"), (int, float)):
                change_points = round((photo["growth_score"] - baseline["height_ratio"]) * 100, 1)
                if change_points > 1.5:
                    direction = "pujant"
                elif change_points < -1.5:
                    direction = "baixant"
                else:
                    direction = "estable"
        return jsonify({"roi": config["roi"], "baseline": baseline,
                        "calibration": config.get("calibration"), "photo": photo,
                        "measurement": measurement, "change_points": change_points,
                        "growth_percent": growth_percent, "growth_factor": factor,
                        "direction": direction})

    @app.post("/api/growth/calibration")
    @login_required
    def growth_calibration():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            abort(400)
        try:
            guides = {key: round(float(payload[key]), 5) for key in
                      ("left_x", "right_x", "bottom_y", "initial_surface_y")}
            photo_id = int(payload["photo_id"])
        except (KeyError, TypeError, ValueError):
            abort(400)
        if (any(not 0 <= value <= 1 for value in guides.values()) or
                guides["right_x"] - guides["left_x"] < 0.04 or
                guides["bottom_y"] - guides["initial_surface_y"] < 0.02):
            return jsonify({"error": "Les línies no delimiten una alçada inicial vàlida."}), 400
        photo = next(iter(read_rows("SELECT id,captured_at,filename,camera_ok,fermentation_id FROM photos WHERE id=?", (photo_id,))), None)
        if not photo or not photo["camera_ok"] or not photo["filename"]:
            return jsonify({"error": "La fotografia de referència ja no està disponible."}), 404
        initial_height = guides["bottom_y"] - guides["initial_surface_y"]
        # Keep enough headroom above the starting surface to detect later
        # expansion; starting the detector at the baseline makes growth
        # physically invisible once the dough rises above that line.
        detector_top = max(0.0, guides["bottom_y"] - 6 * initial_height)
        roi = {"x0": guides["left_x"], "y0": detector_top,
               "x1": guides["right_x"], "y1": guides["bottom_y"]}
        save_growth_roi(roi)
        calibration = {**guides, "photo_id": photo_id, "captured_at": photo["captured_at"],
                       "saved_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        save_growth_calibration(calibration)
        with sqlite3.connect(settings.database_path, timeout=10) as db:
            db.execute("UPDATE photos SET important=1 WHERE id=?", (photo_id,))
        from .growth_analysis import save
        save(calibration,photo["fermentation_id"])
        # Re-seed the detector with a frame processed under the new ROI. This
        # avoids comparing coordinates produced with the previous crop.
        seed_photo = latest_analyzed_photo()
        if seed_photo and seed_photo.get("filename"):
            seed_path = os.path.join(settings.photo_dir, seed_photo["filename"])
        else:
            seed_photo = photo
            seed_path = os.path.join(settings.photo_dir, photo["filename"])
        if os.path.isfile(seed_path):
            try:
                update_photo_analysis(seed_photo["id"], analyze_image(seed_path, roi))
            except Exception:
                log.exception("No s’ha pogut recalcular la darrera detecció amb la nova zona")
        return jsonify({"calibration": growth_config().get("calibration"), "photo": photo})

    @app.delete("/api/growth/calibration")
    @login_required
    def growth_calibration_reset():
        from .growth_analysis import reset
        requested=request.args.get('fermentation_id',type=int)
        if requested is None:
            old=growth_config().get('calibration')
            row=next(iter(read_rows('SELECT fermentation_id FROM photos WHERE id=?',(old['photo_id'],))),None) if old else None
            requested=row['fermentation_id'] if row else None
        reset(requested)
        clear_growth_calibration()
        return jsonify({"calibration": None})

    @app.post("/api/growth/preview")
    @login_required
    def growth_preview():
        # This one-off preview is intentionally not added to the photo history.
        payload = request.get_json(silent=True)
        roi = growth_config()["roi"]
        if payload is not None:
            if not isinstance(payload, dict):
                abort(400)
            supplied_roi = payload.get("roi")
            if supplied_roi is not None:
                if not isinstance(supplied_roi, dict):
                    abort(400)
                try:
                    roi = {key: round(float(supplied_roi[key]), 4)
                           for key in ("x0", "y0", "x1", "y1")}
                except (KeyError, TypeError, ValueError):
                    abort(400)
                if (any(not 0 <= value <= 1 for value in roi.values()) or
                        roi["x1"] - roi["x0"] < 0.06 or roi["y1"] - roi["y0"] < 0.12):
                    abort(400)
        try:
            with tempfile.TemporaryDirectory(prefix="panettone-preview-") as directory:
                path = os.path.join(directory, "preview.jpg")
                capture_photo(path)
                try:
                    analysis = analyze_image(path, roi)
                    measurement = json.loads(analysis["analysis_json"])
                except Exception:
                    # Keep calibration useful if an unusual frame cannot be analyzed.
                    measurement = {"valid": False, "reason": "preview_analysis_failed"}
                with open(path, "rb") as image_file:
                    image = BytesIO(image_file.read())
        except Exception:
            return jsonify({"error": "No s’ha pogut obtenir una captura actual. Comprova que la càmera estigui connectada."}), 503
        image.seek(0)
        response = send_file(image, mimetype="image/jpeg", download_name="growth-preview.jpg", max_age=0)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Growth-Valid"] = "true" if measurement.get("valid") else "false"
        if measurement.get("valid"):
            response.headers["X-Growth-Score"] = str(measurement.get("height_ratio", ""))
            response.headers["X-Growth-Confidence"] = str(measurement.get("confidence", ""))
        else:
            response.headers["X-Growth-Reason"] = str(measurement.get("reason", "unknown"))
        return response

    @app.get("/api/growth/history")
    @login_required
    def growth_readings():
        limit = request.args.get("limit", default=500, type=int)
        if limit is None:
            abort(400)
        return jsonify(growth_history(min(20000, max(1, limit))))

    @app.post("/api/growth/roi")
    @login_required
    def growth_roi():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            abort(400)
        roi = {}
        try:
            for key in ("x0", "y0", "x1", "y1"):
                value = float(payload[key])
                if not 0 <= value <= 1:
                    abort(400)
                roi[key] = round(value, 4)
        except (KeyError, TypeError, ValueError):
            abort(400)
        if roi["x1"] - roi["x0"] < 0.06 or roi["y1"] - roi["y0"] < 0.12:
            abort(400)
        save_growth_roi(roi)
        photo = latest_analyzed_photo()
        if photo and photo.get("filename"):
            path = os.path.join(settings.photo_dir, photo["filename"])
            if os.path.isfile(path):
                analysis = analyze_image(path, roi)
                update_photo_analysis(photo["id"], analysis)
        return growth()

    @app.post("/api/growth/calibrate")
    @login_required
    def growth_calibrate():
        photo = latest_analyzed_photo()
        if not photo:
            return jsonify({"error": "Encara no hi ha cap captura amb detecció fiable."}), 409
        try:
            measurement = json.loads(photo["analysis_json"] or "{}")
        except (TypeError, ValueError):
            measurement = {}
        if (not measurement.get("valid") or
                float(measurement.get("confidence", 0)) < 0.45):
            return jsonify({"error": "La darrera captura no és prou clara per fixar la referència."}), 409
        set_growth_baseline(photo["growth_score"], photo["captured_at"])
        return growth()

    @app.get("/photos/<path:filename>")
    @login_required
    def photo_file(filename):
        if filename in ("", ".") or "/" in filename or ".." in filename:
            abort(404)
        return send_from_directory(settings.photo_dir, filename, conditional=True)

    return app


app = create_app(start_background=False)
