"""Durable hosted run dispatch; accepted commands never imply observed running."""

import asyncio
import hashlib
import json
import logging
import sqlite3
import traceback
import uuid
from contextlib import closing
from datetime import UTC, datetime

import httpx
from jsonschema import ValidationError

from . import (
    agent_inventory,
    app_installations,
    app_storage,
    app_validation,
    operations,
)
from .agent_inventory import utc_now
from .app_engine import ACTIVE, EngineError
from .db import connect

logger = logging.getLogger(__name__)

LAN_FAILURE_MESSAGES = {
    "lan_address_unavailable": (
        "App start refused: LAN address unavailable. Set "
        "RINGFOUR_APP_LAN_ADDRESS on the Daemon or disable LAN publishing."
    ),
    "endpoint_port_in_use": "App start failed: a declared LAN port is already in use on the robot.",
    "endpoint_publish_failed": "App start failed: Docker could not publish the LAN endpoints.",
}


def begin(settings, executor, operation):
    command = app_validation.validate(operation.payload, "device", "start_command")
    with executor.mutex, closing(connect(settings.db_path)) as conn, conn:
        executor.fence()
        conn.execute("BEGIN IMMEDIATE")
        if (
            command["deployment_namespace"] != executor.identity["deployment_namespace"]
            or operation.robot_id != executor.identity["robot_id"]
        ):
            raise EngineError("ownership_conflict")
        known = conn.execute(
            "SELECT snapshot_json FROM app_runs WHERE run_id=?", (command["run_id"],)
        ).fetchone()
        if known:
            if json.loads(known[0]) != command["snapshot"]:
                raise EngineError("ownership_conflict")
            return
        current = app_installations.row(conn, command["installation_id"])
        snapshot = command["snapshot"]
        invalid = (
            not current
            or any(
                current[k] != snapshot[k]
                for k in ("app_id", "revision_id", "configuration_revision_id")
            )
            or json.loads(current["configuration_json"] or "null")
            != snapshot["configuration"]
            or json.loads(current["image_json"] or "{}").get("image")
            != snapshot["image"]
        )
        code = "stale_installation" if invalid else None
        try:
            app_installations.check_idle(conn)
        except app_installations.PreparationError:
            code = "execution_conflict"
        if conn.execute("SELECT 1 FROM app_preparations WHERE state IN ('staging','staged')").fetchone():
            code = "execution_conflict"
        if current is None:
            conn.execute(
                "INSERT INTO app_installations(installation_id,robot_id,app_id,updated_at) VALUES (?,?,?,?)",
                (
                    command["installation_id"],
                    operation.robot_id,
                    snapshot["app_id"],
                    utc_now(),
                ),
            )
        failure = (
            None
            if code is None
            else app_validation.canonical(
                {
                    "code": code,
                    "message": "App start refused: " + code + ".",
                    "details": {"retryable": False},
                }
            )
        )
        conn.execute(
            """INSERT INTO app_runs(run_id,installation_id,robot_id,operation_id,app_id,revision_id,image_digest,configuration_revision_id,snapshot_json,state,requested_at,updated_at,failure_json,observed_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                command["run_id"],
                command["installation_id"],
                operation.robot_id,
                operation.operation_id,
                snapshot["app_id"],
                snapshot["revision_id"],
                snapshot["image"].split("@", 1)[1],
                snapshot["configuration_revision_id"],
                app_validation.canonical(snapshot),
                "accepted" if code is None else "failed",
                utc_now(),
                utc_now(),
                failure,
                None if code is None else utc_now(),
            ),
        )
        if snapshot.get("initial_settings_application_id") is not None:
            settings_revision = snapshot.get("runtime_settings_revision_id")
            settings_values = snapshot.get("runtime_settings")
            if (
                not isinstance(settings_revision, str)
                or not isinstance(settings_values, dict)
                or not isinstance(snapshot.get("initial_settings_application_id"), str)
            ):
                raise EngineError("revision_unavailable")
            conn.execute(
                "INSERT INTO app_settings_applications(application_id,run_id,installation_id,settings_revision_id,values_json,initial) VALUES (?,?,?,?,?,1) ON CONFLICT(application_id) DO NOTHING",
                (
                    snapshot["initial_settings_application_id"],
                    command["run_id"],
                    command["installation_id"],
                    settings_revision,
                    app_validation.canonical(settings_values),
                ),
            )


def fail(settings, executor, run_id, code, details=None):
    with executor.mutex, closing(connect(settings.db_path)) as conn, conn:
        executor.fence()
        failure = {
            "code": code,
            "message": "App start refused: " + code + ".",
            "details": details or {"retryable": False},
        }
        conn.execute(
            "UPDATE app_runs SET state='failed',stdout_sealed=1,stderr_sealed=1,failure_json=?,observed_at=?,updated_at=? WHERE run_id=? AND started_at IS NULL AND state='accepted'",
            (app_validation.canonical(failure), utc_now(), utc_now(), run_id),
        )


def stop(settings, executor, operation):
    c = app_validation.validate(operation.payload, "device", "stop_command")
    with executor.mutex:
        executor.fence()
        if (
            c["deployment_namespace"] != executor.identity["deployment_namespace"]
            or operation.robot_id != executor.identity["robot_id"]
        ):
            raise EngineError("ownership_conflict")
        with closing(connect(settings.db_path)) as conn, conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute(
                "SELECT * FROM app_runs WHERE run_id=? AND installation_id=?",
                (c["expected_run_id"], c["installation_id"]),
            ).fetchone()
            if row is None:
                return  # Start command may not have replayed yet.
            intent = conn.execute(
                "SELECT phase FROM app_engine_intents WHERE run_id=?",
                (c["expected_run_id"],),
            ).fetchone()
            if row["state"] not in ACTIVE:
                return
            if intent is None or intent[0] in ("create", "created"):
                # Definitely never sent start. Leave any created container for exact cleanup.
                conn.execute(
                    "UPDATE app_runs SET state='stopped',observed_at=?,updated_at=?,stdout_sealed=1,stderr_sealed=1 WHERE run_id=?",
                    (utc_now(), utc_now(), row["run_id"]),
                )
                return
    # Executor.stop deliberately releases its mutex while Docker waits for the
    # process. Keep this call outside the validation lock for the same reason:
    # runtime artifact snapshots must be able to use that mutex during shutdown.
    executor.stop(c["expected_run_id"])


def publish(settings, executor, run_id):
    with executor.mutex, closing(connect(settings.db_path)) as conn, conn:
        executor.fence()
        conn.execute("BEGIN IMMEDIATE")
        conn.row_factory = sqlite3.Row
        row = dict(
            conn.execute("SELECT * FROM app_runs WHERE run_id=?", (run_id,)).fetchone()
        )
        observation = {
            k: row[k]
            for k in (
                "run_id",
                "installation_id",
                "state",
                "started_at",
                "ended_at",
                "exit_code",
            )
        }
        if observation["state"] == "starting":
            observation["state"] = "accepted"
        observation["failure"] = (
            None if row["failure_json"] is None else json.loads(row["failure_json"])
        )
        failure = observation["failure"]
        if failure and (message := LAN_FAILURE_MESSAGES.get(failure["code"])):
            # Translate when reporting so failures already persisted can be replayed.
            observation["failure"] = {
                **failure, "code": "execution_failed", "message": message,
            }
        if row["state"] == "running":
            observation["endpoints"] = json.loads(row["endpoints_json"])
        else:
            observation["endpoints"] = []
        fingerprint = app_validation.digest(observation)
        previous = conn.execute(
            "SELECT fingerprint FROM app_run_reports WHERE run_id=?", (run_id,)
        ).fetchone()
        now = row["observed_at"] or utc_now()
        observation["observed_at"] = now
        reports = []
        for record in conn.execute(
            "SELECT * FROM device_operations WHERE kind IN ('app.start','app.stop','app.settings.apply') ORDER BY rowid"
        ).fetchall():
            payload = json.loads(record["payload"])
            if (
                payload.get("run_id", payload.get("expected_run_id")) != run_id
                or conn.execute(
                    "SELECT 1 FROM app_run_operation_reports WHERE operation_id=?",
                    (record["operation_id"],),
                ).fetchone()
            ):
                continue
            is_start = record["kind"] == "app.start"
            is_settings = record["kind"] == "app.settings.apply"
            if is_settings:
                application = conn.execute(
                    "SELECT * FROM app_settings_applications WHERE application_id=? AND run_id=?",
                    (record["operation_id"], run_id),
                ).fetchone()
                if application is None or application["outcome"] is None:
                    continue
            if (is_start and row["started_at"] is None and row["state"] in ACTIVE) or (
                not is_start and not is_settings and row["state"] in ACTIVE
            ):
                continue
            success = (application["outcome"] == "applied") if is_settings else (not is_start or row["started_at"] is not None)
            failure = (
                None
                if success
                else {"code": "settings_rejected", "message": application["reason"] or "The App rejected the settings.", "details": {"retryable": False}}
                if is_settings
                else observation["failure"]
                or {
                    "code": "execution_conflict",
                    "message": "Stopped before launch.",
                    "details": {"retryable": False},
                }
            )
            report = {
                "operation_id": record["operation_id"],
                "installation_id": row["installation_id"],
                "run_id": run_id,
                "kind": "settings.apply" if is_settings else "start" if is_start else "stop",
                "state": "succeeded" if success else "failed",
                "phase": ("applied" if success else "failed")
                if is_settings
                else ("observed_running" if is_start else "stopped")
                if success
                else "failed",
                "observed_at": now,
                "failure": failure,
            }
            if is_settings:
                report["settings_application"] = {
                    "application_id": application["application_id"],
                    "settings_revision_id": application["settings_revision_id"],
                    "outcome": application["outcome"],
                    "reason": application["reason"],
                }
            encoded = app_validation.canonical(report)
            conn.execute(
                "INSERT INTO app_run_operation_reports VALUES (?,?)",
                (record["operation_id"], encoded),
            )
            conn.execute(
                "UPDATE device_operations SET state=?,updated_at=? WHERE operation_id=?",
                (report["state"], now, record["operation_id"]),
            )
            reports.append(report)
        if previous and previous[0] == fingerprint and not reports:
            latest = conn.execute("SELECT body_json FROM app_observation_outbox WHERE route='observations' AND json_extract(body_json,'$.runs[0].run_id')=? ORDER BY sequence DESC LIMIT 1", (run_id,)).fetchone()
            if latest:
                last = json.loads(latest[0])["runs"][0]["observed_at"]
                if (datetime.fromisoformat(now) - datetime.fromisoformat(last)).total_seconds() < 30:
                    return
        sequence = conn.execute(
            "SELECT last_sequence+1 FROM app_observation_streams WHERE route='observations'"
        ).fetchone()[0]
        report = {
            "app_protocol_version": 1,
            "deployment_namespace": executor.identity["deployment_namespace"],
            "report_id": str(uuid.uuid4()),
            "report_sequence": sequence,
            "operations": reports,
            "installations": [],
            "runs": [observation],
        }
        app_validation.validate(report, "device", "observations")
        encoded = app_validation.canonical(report)
        conn.execute(
            "INSERT INTO app_observation_outbox(route,sequence,report_id,deployment_namespace,body_sha256,body_json,created_at) VALUES ('observations',?,?,?,?,?,?)",
            (
                sequence,
                report["report_id"],
                report["deployment_namespace"],
                hashlib.sha256(encoded.encode()).hexdigest(),
                encoded,
                utc_now(),
            ),
        )
        conn.execute(
            "INSERT INTO app_run_reports VALUES (?,?) ON CONFLICT(run_id) DO UPDATE SET fingerprint=excluded.fingerprint",
            (run_id, fingerprint),
        )


async def launch(settings, executor, operation, client):
    run_id = operation.payload["run_id"]
    row, intent = executor.row(run_id)
    if row["state"] not in ACTIVE:
        return
    details = {"retryable": False}
    try:
        if intent:
            await asyncio.to_thread(executor.start, run_id)
            return
        if operations.is_expired(operation.deadline_at, datetime.now(UTC)):
            raise EngineError("deadline_exceeded")
        snapshot = operation.payload["snapshot"]
        response = await client.get(
            "/v1/device/app-revisions/" + snapshot["revision_id"],
            params={"operation_id": operation.operation_id},
        )
        response.raise_for_status()
        revision = response.json()
        manifest = app_validation.validate_manifest(revision["manifest"])
        if (
            revision["id"] != snapshot["revision_id"]
            or revision["app_id"] != snapshot["app_id"]
            or app_validation.digest(manifest) != snapshot["manifest_digest"]
        ):
            raise EngineError("revision_unavailable")
        declared = manifest.get("endpoints", [])
        if snapshot.get("endpoints", []) not in ([], declared):
            raise EngineError("revision_unavailable")
        app_validation.validate_configuration(manifest, snapshot["configuration"])
        if app_validation.configuration_environment(manifest, snapshot["configuration"]) != snapshot.get("configuration_environment", {}):
            raise EngineError("revision_unavailable")
        declaration = manifest.get("storage", {})
        expected_storage = None
        if declaration.get("persistent", False) or declaration.get("shared", []):
            expected_storage = {"persistent": declaration.get("persistent", False),
                                "shared": declaration.get("shared", [])}
        if snapshot.get("storage") != expected_storage:
            raise EngineError("revision_unavailable")
        checked = await agent_inventory.check_fresh(settings, manifest)
        if checked["status"] != "compatible":
            for key in ("missing_required", "missing_native"):
                if checked.get(key):
                    details[key] = checked[key]
            if checked["status"] == "inventory_unavailable":
                details["inventory_observed_at"] = checked.get("inventory_observed_at")
            if checked["status"] == "no_matching_image":
                details.update(
                    executor.engine.platform().model_dump(exclude={"native_facts"})
                )
            raise EngineError(checked["status"])
        if checked["target"]["image"] != snapshot["image"]:
            raise EngineError("revision_unavailable")
        # Stop may have arrived during the network/capability checks.
        with closing(connect(settings.db_path)) as conn:
            stopped = conn.execute(
                "SELECT 1 FROM device_operations WHERE kind='app.stop' AND json_extract(payload,'$.expected_run_id')=?",
                (run_id,),
            ).fetchone()
        if stopped:
            return
        await asyncio.to_thread(executor.start, run_id)
    except EngineError as error:
        if error.code == "engine_unavailable":
            raise
        if (
            error.code == "native_requirement_unavailable"
            and "missing_native" not in details
        ):
            details["missing_native"] = ["owner_workload_policy"]
        await asyncio.to_thread(fail, settings, executor, run_id, error.code, details)
    except (ValidationError, KeyError, TypeError, ValueError):
        await asyncio.to_thread(
            fail, settings, executor, run_id, "revision_unavailable"
        )


async def tick(settings, executor, headers):
    async with httpx.AsyncClient(
        base_url=executor.identity["platform_url"], headers=headers, timeout=15
    ) as client:
        await app_installations.deliver(settings, client)
        try:
            await app_storage.sync(settings, executor, client)
        except (httpx.HTTPError, EngineError, ValueError, sqlite3.Error) as error:
            logger.warning("App storage reconciliation pending (%s); retaining intent.", type(error).__name__)
        with closing(connect(settings.db_path)) as conn:
            starts = [
                operations.get(settings.db_path, r[0])
                for r in conn.execute(
                    "SELECT operation_id FROM device_operations WHERE kind='app.start' AND state IN ('accepted','running')"
                ).fetchall()
            ]
            stops = [
                operations.get(settings.db_path, r[0])
                for r in conn.execute(
                    "SELECT operation_id FROM device_operations WHERE kind='app.stop' AND state IN ('accepted','running')"
                ).fetchall()
            ]
        for operation in starts:
            await asyncio.to_thread(begin, settings, executor, operation)
        for operation in stops:
            await asyncio.to_thread(stop, settings, executor, operation)
        for operation in starts:
            await launch(settings, executor, operation, client)
        with closing(connect(settings.db_path)) as conn:
            runs = [
                r[0] for r in conn.execute("SELECT run_id FROM app_runs").fetchall()
            ]
        for run_id in runs:
            try:
                await asyncio.to_thread(publish, settings, executor, run_id)
            except ValidationError:
                logger.warning(
                    "App run %s observation failed schema validation; retaining local state.",
                    run_id,
                )
        await app_installations.deliver(settings, client)


async def run(settings, manager):
    while True:
        manager.app_work.clear()
        if (
            manager.app_executor
            and manager.connected
            and hasattr(manager, "app_headers")
        ):
            try:
                await tick(settings, manager.app_executor, manager.app_headers)
            except (httpx.HTTPError, ValueError, sqlite3.Error) as error:
                # Report the failing boundary without dumping configuration or credentials.
                frames = traceback.extract_tb(error.__traceback__)
                location = frames[-1] if frames else None
                logger.warning(
                    "App run reconciliation/delivery pending (%s at %s:%s); retaining intent.",
                    type(error).__name__, location.filename if location else "unknown", location.lineno if location else 0,
                )
        try:
            await asyncio.wait_for(manager.app_work.wait(), timeout=0.5)
        except TimeoutError:
            pass
