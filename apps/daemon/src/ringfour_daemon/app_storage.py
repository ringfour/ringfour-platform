"""Daemon-owned, robot-local App volumes and durable storage observations."""

import io
import json
import logging
import os
import re
import tarfile
import time
import uuid
from contextlib import closing
from pathlib import Path
from urllib.parse import quote


from . import app_validation
from .agent_inventory import utc_now
from .app_engine import EngineError
from .db import connect

logger = logging.getLogger(__name__)
GROUP_ID = 19704
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\Z")
SHARED = re.compile(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*\Z")
_next_sync = 0.0


def identity(executor, scope, name, installation_id=None):
    robot = executor.identity["robot_id"]
    namespace = executor.identity["deployment_namespace"]
    if not UUID.fullmatch(robot) or not UUID.fullmatch(namespace):
        raise EngineError("ownership_conflict")
    if scope == "private":
        if not UUID.fullmatch(name) or installation_id != name:
            raise EngineError("ownership_conflict")
    elif scope == "shared":
        if installation_id is not None or len(name) > 32 or not SHARED.fullmatch(name):
            raise EngineError("ownership_conflict")
    else:
        raise EngineError("ownership_conflict")
    docker_name = f"rf-app-{scope}-{robot}-{namespace}-{name}"
    labels = {
        "eu.ringfour.robot-id": robot,
        "eu.ringfour.deployment-namespace": namespace,
        "eu.ringfour.storage-scope": scope,
        "eu.ringfour.storage-name": name,
    }
    if installation_id:
        labels["eu.ringfour.installation-id"] = installation_id
    return docker_name, labels


def ensure_volume(executor, scope, name, installation_id=None, *, create=True):
    docker_name, labels = identity(executor, scope, name, installation_id)
    response = executor.engine.request("GET", "/volumes/" + quote(docker_name, safe=""), missing=True)
    volume = None if response is None else response.json()
    if volume is None and create:
        volume = executor.engine.request("POST", "/volumes/create", json={
            "Name": docker_name, "Driver": "local", "Labels": labels,
        }).json()
    if volume is None:
        raise EngineError("storage_unavailable")
    if volume.get("Name") != docker_name or volume.get("Driver") != "local" or any(
        (volume.get("Labels") or {}).get(key) != value for key, value in labels.items()
    ):
        raise EngineError("ownership_conflict")
    return docker_name


def mounts(executor, row):
    storage = json.loads(row["snapshot_json"]).get("storage")
    if not storage:
        return []
    result = []
    if storage["persistent"]:
        source = ensure_volume(executor, "private", row["installation_id"], row["installation_id"])
        result.append({"Type": "volume", "Source": source, "Target": "/data", "ReadOnly": False,
                       "VolumeOptions": {"NoCopy": True}})
    for shared in storage["shared"]:
        source = ensure_volume(executor, "shared", shared["name"])
        result.append({"Type": "volume", "Source": source, "Target": "/shared/" + shared["name"],
                       "ReadOnly": shared["access"] == "read-only", "VolumeOptions": {"NoCopy": True}})
    return result


def verify_mounts(executor, row, container):
    storage = json.loads(row["snapshot_json"]).get("storage")
    if not storage:
        return
    expected = {}
    if storage["persistent"]:
        source = ensure_volume(executor, "private", row["installation_id"], row["installation_id"], create=False)
        expected["/data"] = (source, False)
    for shared in storage["shared"]:
        source = ensure_volume(executor, "shared", shared["name"], create=False)
        expected["/shared/" + shared["name"]] = (source, shared["access"] == "read-only")
    actual = container.get("HostConfig", {}).get("Mounts") or []
    found = {item.get("Target"): (item.get("Source"), bool(item.get("ReadOnly", False)))
             for item in actual if item.get("Target") in expected}
    allowed = set(expected) | ({"/artifacts"} if executor.settings.app_runtime_url else set())
    if (found != expected or {item.get("Target") for item in actual} != allowed or
            any(item.get("Type") != "volume" for item in actual) or
            (bool(storage["shared"]) and container.get("HostConfig", {}).get("GroupAdd") != [str(GROUP_ID)])):
        raise EngineError("ownership_conflict")


def prepare(executor, row, user):
    storage = json.loads(row["snapshot_json"]).get("storage")
    if not storage:
        return
    uid, _, gid = user.partition(":")
    uid, gid = int(uid), int(gid or uid)
    directories = []
    if storage["persistent"]:
        directories.append(("/", "data", uid, gid, 0o700))
    if any(item["access"] == "read-write" for item in storage["shared"]):
        directories += [("/shared", item["name"], 0, GROUP_ID, 0o770)
                        for item in storage["shared"] if item["access"] == "read-write"]
    for target, name, owner, group, mode in directories:
        archive = io.BytesIO()
        with tarfile.open(fileobj=archive, mode="w") as tar:
            info = tarfile.TarInfo(name)
            info.type = tarfile.DIRTYPE
            info.mode, info.uid, info.gid = mode, owner, group
            tar.addfile(info)
        executor.engine.request("PUT", "/containers/" + row["container_id"] + "/archive",
                                params={"path": target}, content=archive.getvalue())


def _delete(executor, record):
    name, labels = identity(executor, record["scope"], record["name"], record["installation_id"])
    response = executor.engine.request("GET", "/volumes/" + quote(name, safe=""), missing=True)
    if response is None:
        return
    current = response.json()
    if current.get("Driver") != "local" or any((current.get("Labels") or {}).get(key) != value for key, value in labels.items()):
        raise EngineError("ownership_conflict")
    for container in executor.engine.owned(executor.identity["robot_id"], executor.identity["deployment_namespace"]):
        detail = executor.engine.container(container["Id"])
        if detail and any(mount.get("Name") == name or mount.get("Source") == name
                          for mount in detail.get("Mounts", [])):
            raise EngineError("execution_conflict")
    try:
        executor.engine.request("DELETE", "/volumes/" + quote(name, safe=""))
    except EngineError as error:
        raise EngineError("execution_conflict") from error


def _usage(executor):
    try:
        response = executor.engine.request("GET", "/system/df", params={"type": "volume"}).json()
        return {item["Name"]: item.get("UsageData", {}).get("Size") if isinstance(item.get("UsageData"), dict) and isinstance(item["UsageData"].get("Size"), int) and item["UsageData"]["Size"] >= 0 else None
                for item in response.get("Volumes") or [] if isinstance(item, dict) and item.get("Name")}
    except (EngineError, KeyError, TypeError, ValueError):
        return {}


def _free_bytes(executor, volume_names):
    try:
        root = executor.engine.request("GET", "/info").json().get("DockerRootDir")
        if not root:
            return None
        for name in volume_names:
            response = executor.engine.request("GET", "/volumes/" + quote(name, safe=""), missing=True)
            mountpoint = None if response is None else response.json().get("Mountpoint")
            if mountpoint and Path(mountpoint).is_dir() and Path(mountpoint).resolve().is_relative_to(Path(root).resolve()):
                stats = os.statvfs(mountpoint)
                return stats.f_bavail * stats.f_frsize
        return None
    except (EngineError, OSError, ValueError, TypeError):
        return None


def _pending(db_path):
    with closing(connect(db_path)) as conn:
        row = conn.execute("SELECT body_json FROM app_storage_outbox WHERE acknowledged_at IS NULL ORDER BY sequence LIMIT 1").fetchone()
    return None if row is None else json.loads(row[0])


def _queue(db_path, namespace, volumes, free_bytes):
    with closing(connect(db_path)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        previous = conn.execute("SELECT body_json FROM app_storage_outbox WHERE acknowledged_at IS NULL ORDER BY sequence LIMIT 1").fetchone()
        if previous:
            return json.loads(previous[0])
        sequence = conn.execute("SELECT COALESCE(MAX(sequence), 0) + 1 FROM app_storage_outbox").fetchone()[0]
        report = {"deployment_namespace": namespace, "report_id": str(uuid.uuid4()),
                  "report_sequence": sequence, "observed_at": utc_now(),
                  "free_bytes": free_bytes, "volumes": volumes}
        app_validation.validate(report, "storage", "device_report")
        conn.execute("INSERT INTO app_storage_outbox(sequence,report_id,deployment_namespace,body_json,created_at) VALUES (?,?,?,?,?)",
                     (sequence, report["report_id"], namespace, app_validation.canonical(report), report["observed_at"]))
        return report


def _ack(db_path, report, receipt):
    if receipt.get("report_id") != report["report_id"] or receipt.get("report_sequence") != report["report_sequence"]:
        raise ValueError("storage acknowledgement does not match report")
    with closing(connect(db_path)) as conn, conn:
        conn.execute("UPDATE app_storage_outbox SET acknowledged_at=? WHERE report_id=? AND acknowledged_at IS NULL",
                     (receipt["received_at"], report["report_id"]))
        conn.execute("DELETE FROM app_storage_outbox WHERE acknowledged_at IS NOT NULL AND sequence < (SELECT MAX(sequence) FROM app_storage_outbox)")


async def sync(settings, executor, client):
    global _next_sync
    if time.monotonic() < _next_sync:
        return
    _next_sync = time.monotonic() + 15
    pending = _pending(settings.db_path)
    if pending is None:
        response = await client.get("/v1/device/app-storage-work")
        response.raise_for_status()
        work = app_validation.validate(response.json(), "storage", "device_work")
        if work["robot_id"] != executor.identity["robot_id"] or work["deployment_namespace"] != executor.identity["deployment_namespace"]:
            raise EngineError("ownership_conflict")
        if len({item["id"] for item in work["volumes"]}) != len(work["volumes"]):
            raise EngineError("ownership_conflict")
        measured = _usage(executor)
        results = []
        for record in work["volumes"]:
            try:
                if record["state"] == "deleting":
                    _delete(executor, record)
                    state = "deleted"
                else:
                    ensure_volume(executor, record["scope"], record["name"], record["installation_id"])
                    state = "available"
                error = None
            except EngineError as cause:
                state, error = "error", cause.code
            result = {"volume_id": record["id"], "state": state,
                      "usage_bytes": measured.get(identity(executor, record["scope"], record["name"], record["installation_id"])[0]) if state == "available" else None}
            if error:
                result["error_code"] = error if error in ("ownership_conflict", "storage_unavailable", "execution_conflict") else "storage_unavailable"
            results.append(result)
        available_names = [identity(executor, item["scope"], item["name"], item["installation_id"])[0]
                           for item in work["volumes"] if item["state"] != "deleting"]
        pending = _queue(settings.db_path, work["deployment_namespace"], results, _free_bytes(executor, available_names))
    response = await client.put("/v1/device/app-storage-observations", json=pending)
    response.raise_for_status()
    _ack(settings.db_path, pending, response.json())
