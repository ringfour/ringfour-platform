"""Pinned Docker REST boundary and durable owner-scoped workload lifecycle."""

import asyncio
import base64
import fcntl
import io
import json
import logging
import os
import re
import sqlite3
import struct
import tarfile
import tempfile
import threading
import zipfile
from contextlib import closing
from datetime import UTC, datetime
from functools import wraps
from pathlib import Path
from urllib.parse import quote

import httpx

from .agent_inventory import utc_now
from .app_protocol import Platform, ownership_labels
from .db import connect
from .enrollment import load_identity

API = "/v1.46"
ACTIVE = ("accepted", "starting", "running")


class EngineError(ValueError):
    def __init__(self, code="engine_unavailable"):
        self.code = code
        super().__init__(code)


class Engine:
    def __init__(self, settings, transport=None):
        self.settings = settings
        self.client = httpx.Client(
            base_url="http://engine",
            timeout=120,
            transport=transport or httpx.HTTPTransport(uds=settings.engine_socket),
        )

    def close(self):
        self.client.close()

    def request(self, method, path, *, missing=False, **kwargs):
        try:
            response = self.client.request(method, API + path, **kwargs)
            if missing and response.status_code == 404:
                return None
            response.raise_for_status()
            return response
        except (httpx.HTTPError, ValueError) as error:
            raise EngineError() from error

    def platform(self):
        try:
            value = self.request("GET", "/info", timeout=2).json()
            arch = {"x86_64": "amd64", "aarch64": "arm64"}.get(
                value["Architecture"], value["Architecture"]
            )
            return Platform(
                os=value["OSType"],
                architecture=arch,
                native_facts=list(self.settings.engine_native_facts),
            )
        except (KeyError, ValueError) as error:
            raise EngineError() from error

    def image(self, reference):
        response = self.request(
            "GET", "/images/" + quote(reference, safe="") + "/json", missing=True
        )
        return None if response is None else response.json()

    def pull(self, target, authorization):
        reference = target["image"]
        if not re.fullmatch(r"[^\s@]+@sha256:[0-9a-f]{64}", reference):
            raise EngineError("revision_unavailable")
        registry_auth = (
            {}
            if authorization["kind"] == "anonymous"
            else {"registrytoken": authorization["token"]}
        )
        auth = base64.urlsafe_b64encode(json.dumps(registry_auth).encode()).decode()
        try:
            with self.client.stream(
                "POST",
                API + "/images/create",
                params={
                    "fromImage": reference,
                    "platform": target["os"] + "/" + target["architecture"],
                },
                headers={"X-Registry-Auth": auth},
            ) as response:
                response.raise_for_status()
                for line in response.iter_lines():
                    if line:
                        event = json.loads(line)
                        if "error" in event or "errorDetail" in event:
                            description = str(
                                event.get("error", event.get("errorDetail"))
                            ).lower()
                            storage = any(
                                text in description
                                for text in (
                                    "no space left",
                                    "disk full",
                                    "not enough space",
                                )
                            )
                            raise EngineError(
                                "storage_unavailable" if storage else "pull_failed"
                            )
        except EngineError:
            raise
        except (httpx.HTTPError, ValueError) as error:
            raise EngineError("pull_failed") from error
        image = self.image(reference)
        if (
            not image
            or reference not in image.get("RepoDigests", [])
            or (image["Os"], image["Architecture"])
            != (target["os"], target["architecture"])
        ):
            raise EngineError("revision_unavailable")
        return image

    def container(self, identifier):
        response = self.request(
            "GET", "/containers/" + quote(identifier, safe="") + "/json", missing=True
        )
        return None if response is None else response.json()

    def owned(self, robot, namespace):
        filters = {
            "label": [
                f"eu.ringfour.robot-id={robot}",
                f"eu.ringfour.deployment-namespace={namespace}",
            ]
        }
        return self.request(
            "GET",
            "/containers/json",
            params={"all": "true", "filters": json.dumps(filters)},
        ).json()

    def network(self):
        name = self.settings.app_network
        if not name or name in ("host", "none"):
            raise EngineError("native_requirement_unavailable")
        value = self.request("GET", "/networks/" + quote(name, safe="")).json()
        if value.get("Driver") in ("host", "null"):
            raise EngineError("native_requirement_unavailable")
        return value["Id"]

    def output(self, identifier):
        response = self.request(
            "GET",
            "/containers/" + identifier + "/logs",
            params={"stdout": "true", "stderr": "true", "tail": "all"},
        )
        streams = {1: bytearray(), 2: bytearray()}
        raw = response.content
        while raw:
            if len(raw) < 8:
                raise EngineError("execution_failed")
            stream, length = raw[0], struct.unpack(">I", raw[4:8])[0]
            if stream not in streams or len(raw) < 8 + length:
                raise EngineError("execution_failed")
            streams[stream].extend(raw[8 : 8 + length])
            raw = raw[8 + length :]
        return bytes(streams[1]), bytes(streams[2])


def serialized(action):
    @wraps(action)
    def call(self, *args, **kwargs):
        with self.mutex:
            return action(self, *args, **kwargs)

    return call


class Executor:
    def __init__(self, settings, engine=None):
        self.settings = settings
        self.engine = engine or Engine(settings)
        self.lock = None
        self.identity = None
        self.mutex = threading.RLock()

    def open(self):
        self.identity = load_identity(self.settings.db_path)
        if not self.identity or not self.identity.get("deployment_namespace"):
            raise EngineError("ownership_conflict")
        path = self.settings.db_path + ".apps.lock"
        descriptor = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            os.close(descriptor)
            raise EngineError("ownership_conflict") from None
        self.lock = descriptor
        return self

    @serialized
    def close(self):
        if self.lock is not None:
            os.close(self.lock)
            self.lock = None
        self.engine.close()

    def fence(self):
        if self.lock is None or load_identity(self.settings.db_path) != self.identity:
            raise EngineError("ownership_conflict")

    def row(self, run_id):
        self.fence()
        with closing(connect(self.settings.db_path)) as conn:
            conn.row_factory = sqlite3.Row
            row = conn.execute(
                "SELECT * FROM app_runs WHERE run_id=?", (run_id,)
            ).fetchone()
            intent = conn.execute(
                "SELECT * FROM app_engine_intents WHERE run_id=?", (run_id,)
            ).fetchone()
        if not row or row["robot_id"] != self.identity["robot_id"]:
            raise EngineError("ownership_conflict")
        return dict(row), None if intent is None else dict(intent)

    def labels(self, row):
        labels = ownership_labels(
            row["robot_id"],
            self.identity["deployment_namespace"],
            row["installation_id"],
            row["run_id"],
        )
        development = json.loads(row["snapshot_json"]).get("development")
        if development:
            labels.update({"eu.ringfour.development-session": development["session_id"],
                           "eu.ringfour.source-sha256": development["archive_sha256"]})
        return labels

    def expected_bindings(self, row, intent):
        endpoints = json.loads(row["snapshot_json"]).get("endpoints", [])
        address = intent["lan_address"]
        return {
            f'{entry["port"]}/tcp': [{
                "HostIp": address,
                "HostPort": str(entry["port"]) if intent["fixed_endpoint_ports"] else "",
            }]
            for entry in endpoints
        }

    def observed_endpoints(self, container, row, intent, now):
        declarations = json.loads(row["snapshot_json"]).get("endpoints", [])
        ports = container.get("NetworkSettings", {}).get("Ports") or {}
        result = []
        for entry in declarations:
            bindings = ports.get(f'{entry["port"]}/tcp')
            if not isinstance(bindings, list) or len(bindings) != 1:
                raise EngineError("ownership_conflict")
            binding = bindings[0]
            if binding.get("HostIp") != intent["lan_address"] or not str(binding.get("HostPort", "")).isdigit() or not 1 <= int(binding["HostPort"]) <= 65535:
                raise EngineError("ownership_conflict")
            if intent["fixed_endpoint_ports"] and int(binding["HostPort"]) != entry["port"]:
                raise EngineError("ownership_conflict")
            result.append({"name": entry["name"], "port": entry["port"], "protocol": "http",
                           "host_ip": binding["HostIp"], "host_port": int(binding["HostPort"]),
                           "state": "published", "observed_at": now})
        return result

    def verify(self, container, row, intent):
        if any(
            container.get("Config", {}).get("Labels", {}).get(k) != v
            for k, v in self.labels(row).items()
        ):
            raise EngineError("ownership_conflict")
        networks = container.get("NetworkSettings", {}).get("Networks", {}).values()
        attached = {n["NetworkID"] for n in networks if n.get("NetworkID")}
        created = container["State"]["Status"] == "created"
        if (
            container.get("Image") != intent["image_id"]
            or container.get("HostConfig", {}).get("NetworkMode")
            != intent["network_id"]
            or (attached != {intent["network_id"]} and not (created and not attached))
        ):
            raise EngineError("ownership_conflict")
        expected = self.expected_bindings(row, intent)
        actual = container.get("HostConfig", {}).get("PortBindings") or {}
        if container["State"]["Status"] not in ("exited", "dead") and (
            set(actual) != set(expected) or any(
                len(actual[key]) != 1 or actual[key][0].get("HostIp") != intent["lan_address"]
                or (intent["fixed_endpoint_ports"] and actual[key][0].get("HostPort") != expected[key][0]["HostPort"])
                for key in expected
            )
        ):
            if container["State"].get("Running"):
                with closing(connect(self.settings.db_path)) as conn, conn:
                    conn.execute("UPDATE app_engine_intents SET stop_requested=1 WHERE run_id=?", (row["run_id"],))
                self.engine.request("POST", "/containers/" + container["Id"] + "/stop", params={"t": 10})
            raise EngineError("ownership_conflict")
        if row["container_id"] is not None and row["container_id"] != container["Id"]:
            raise EngineError("ownership_conflict")
        from . import app_storage
        app_storage.verify_mounts(self, row, container)

    def phase(self, run_id, phase):
        with closing(connect(self.settings.db_path)) as conn, conn:
            conn.execute(
                "UPDATE app_engine_intents SET phase=?,updated_at=? WHERE run_id=?",
                (phase, utc_now(), run_id),
            )

    def deadline(self, row):
        with closing(connect(self.settings.db_path)) as conn:
            deadline = conn.execute(
                "SELECT deadline_at FROM device_operations WHERE operation_id=?",
                (row["operation_id"],),
            ).fetchone()[0]
        if datetime.fromisoformat(deadline) <= datetime.now(UTC):
            raise EngineError("deadline_exceeded")

    @serialized
    def prepare_image(self, target, authorization):
        self.fence()
        return self.engine.pull(target, authorization)

    @serialized
    def create(self, run_id):
        row, intent = self.row(run_id)
        if intent:
            return self.reconcile(run_id)
        if row["state"] != "accepted":
            raise EngineError("stale_installation")
        self.deadline(row)
        snapshot = json.loads(row["snapshot_json"])
        image = self.engine.image(snapshot["image"])
        if not image or snapshot["image"] not in image.get("RepoDigests", []):
            raise EngineError("revision_unavailable")
        # Image metadata must supply a plain entrypoint and a non-root UID.
        config = image["Config"]
        if not config.get("Entrypoint") or not re.fullmatch(
            r"[1-9][0-9]*(?::[0-9]+)?", config.get("User", "")
        ):
            raise EngineError("native_requirement_unavailable")
        if snapshot.get("development") and (
            (image["Config"].get("Labels") or {}).get("eu.ringfour.development-source") != "/workspace"
            or image["Config"].get("WorkingDir") != "/workspace"
        ):
            raise EngineError("revision_unavailable")
        network = self.engine.network()
        name = "rf-" + row["robot_id"] + "-" + run_id
        with closing(connect(self.settings.db_path)) as conn, conn:
            conn.execute(
                "INSERT INTO app_engine_intents(run_id,robot_id,deployment_namespace,image_id,network_id,container_name,phase,stop_requested,updated_at,lan_address,fixed_endpoint_ports) VALUES (?,?,?,?,?,?,?,0,?,?,1)",
                (
                    run_id,
                    row["robot_id"],
                    self.identity["deployment_namespace"],
                    image["Id"],
                    network,
                    name,
                    "create",
                    utc_now(),
                    self.settings.app_lan_address if snapshot.get("endpoints") else None,
                ),
            )
        return self.reconcile(run_id)

    @serialized
    def reconcile(self, run_id):
        row, intent = self.row(run_id)
        if intent is None:
            return self.create(run_id)
        if intent["phase"] == "removed":
            return row
        if json.loads(row["snapshot_json"]).get("endpoints") and intent["lan_address"] != self.settings.app_lan_address and row["state"] in ACTIVE:
            container = self.engine.container(row["container_id"] or intent["container_name"])
            if container:
                self.verify(container, row, intent)
                if container["State"].get("Running"):
                    with closing(connect(self.settings.db_path)) as conn, conn:
                        conn.execute("UPDATE app_engine_intents SET stop_requested=1 WHERE run_id=?", (run_id,))
                    self.engine.request("POST", "/containers/" + container["Id"] + "/stop", params={"t": 10})
                elif container["State"]["Status"] == "created":
                    self.engine.request("DELETE", "/containers/" + container["Id"])
                    return self.interrupt(run_id)
            else:
                return self.interrupt(run_id)
            # Reconciliation below records the terminal state and clears published metadata.
            row, intent = self.row(run_id)

        matches = [
            c
            for c in self.engine.owned(
                row["robot_id"], self.identity["deployment_namespace"]
            )
            if c.get("Labels", {}).get("eu.ringfour.run-id") == run_id
        ]
        if len(matches) > 1:
            raise EngineError("ownership_conflict")
        container = self.engine.container(
            row["container_id"] or intent["container_name"]
        )
        if matches and (container is None or matches[0]["Id"] != container["Id"]):
            raise EngineError("ownership_conflict")
        if not container:
            if row["state"] not in ACTIVE:
                return row
            if intent["phase"] != "create":
                return self.interrupt(run_id)
            self.deadline(row)
            snapshot = json.loads(row["snapshot_json"])
            from . import app_runtime
            body = {
                "Image": intent["image_id"],
                "Labels": self.labels(row),
                "Env": [
                    "RINGFOUR_AGENT_URL=" + (self.settings.agent_uri or ""),
                    "RINGFOUR_APP_CONFIG=/app/ringfour-config.json",
                ] + [
                    name + "=" + value
                    for name, value in sorted(snapshot.get("configuration_environment", {}).items())
                ] + app_runtime.environment(self.settings, row),
                "HostConfig": {
                    "NetworkMode": intent["network_id"],
                    "ReadonlyRootfs": False,
                    "CapDrop": ["ALL"],
                    "SecurityOpt": ["no-new-privileges:true"],
                    "IpcMode": "private",
                    "Tmpfs": {"/dev/shm": "rw,nosuid,nodev,noexec,mode=1777,size=100%"},
                    "AutoRemove": False,
                    "LogConfig": {
                        "Type": "json-file",
                        "Config": {"max-size": "1m", "max-file": "1"},
                    },
                },
            }
            bindings = self.expected_bindings(row, intent)
            if bindings:
                body["ExposedPorts"] = {key: {} for key in bindings}
                body["HostConfig"]["PortBindings"] = bindings
            if self.settings.app_runtime_url:
                body["HostConfig"]["Mounts"] = [app_runtime.volume(self, row)]
            from . import app_storage
            storage_mounts = app_storage.mounts(self, row)
            if storage_mounts:
                body["HostConfig"].setdefault("Mounts", []).extend(storage_mounts)
                if json.loads(row["snapshot_json"])["storage"]["shared"]:
                    body["HostConfig"]["GroupAdd"] = [str(app_storage.GROUP_ID)]
            self.fence()
            try:
                self.engine.request(
                    "POST",
                    "/containers/create",
                    params={"name": intent["container_name"]},
                    json=body,
                )
            except EngineError as error:
                if bindings:
                    raise EngineError("endpoint_publish_failed") from error
                raise
            container = self.engine.container(intent["container_name"])
        self.verify(container, row, intent)
        with closing(connect(self.settings.db_path)) as conn, conn:
            conn.execute(
                "UPDATE app_runs SET container_id=?,updated_at=? WHERE run_id=?",
                (container["Id"], utc_now(), run_id),
            )
        state = container["State"]
        if state["Status"] == "created":
            if intent["phase"] in ("start", "observed", "terminal"):
                return self.interrupt(run_id)
            self.phase(run_id, "created")
            return self.row(run_id)[0]
        if state["Status"] not in ("running", "exited", "dead"):
            raise EngineError("engine_unavailable")
        started = state.get("StartedAt")
        if not started or started.startswith("0001-"):
            return self.interrupt(run_id)
        if row["state"] not in ACTIVE:
            return row
        started = datetime.fromisoformat(started).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
        now = utc_now()
        endpoints = [] if state["Status"] != "running" else self.observed_endpoints(container, row, intent, now)
        stdout, stderr = self.engine.output(container["Id"])
        # Keep the durable prefix if engine retention has rotated earlier bytes.
        # A discontinuity is explicit truncation, never deletion of saved output.
        lost_stdout = not stdout.startswith(bytes(row["stdout"]))
        lost_stderr = not stderr.startswith(bytes(row["stderr"]))
        if lost_stdout:
            stdout = bytes(row["stdout"])
        if lost_stderr:
            stderr = bytes(row["stderr"])
        terminal = state["Status"] in ("exited", "dead")
        result = (
            "stopped"
            if intent["stop_requested"]
            else "succeeded"
            if state.get("ExitCode") == 0
            else "failed"
        )
        with closing(connect(self.settings.db_path)) as conn, conn:
            # SQLite permits only observed running -> terminal; preserve fast exits.
            conn.execute(
                "UPDATE app_runs SET state='running',started_at=?,observed_at=?,updated_at=? WHERE run_id=?",
                (started, now, now, run_id),
            )
            conn.execute(
                "UPDATE app_runs SET stdout=?,stderr=?,stdout_truncated=?,stderr_truncated=?,stdout_sealed=?,stderr_sealed=? WHERE run_id=?",
                (
                    stdout[:65536],
                    stderr[:65536],
                    int(row["stdout_truncated"] or lost_stdout or len(stdout) > 65536),
                    int(row["stderr_truncated"] or lost_stderr or len(stderr) > 65536),
                    int(terminal),
                    int(terminal),
                    run_id,
                ),
            )
            conn.execute("UPDATE app_runs SET endpoints_json=? WHERE run_id=?", (json.dumps(endpoints), run_id))
            if terminal:
                failure = (
                    None
                    if result in ("stopped", "succeeded")
                    else json.dumps(
                        {
                            "code": "execution_failed",
                            "message": "App process failed.",
                            "details": {"retryable": False},
                        }
                    )
                )
                conn.execute(
                    "UPDATE app_runs SET state=?,ended_at=?,exit_code=?,failure_json=? WHERE run_id=?",
                    (result, datetime.fromisoformat(state["FinishedAt"]).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ"), state["ExitCode"], failure, run_id),
                )
            conn.execute(
                "UPDATE app_engine_intents SET phase=?,updated_at=? WHERE run_id=?",
                ("terminal" if terminal else "observed", now, run_id),
            )
        return self.row(run_id)[0]

    @serialized
    def start(self, run_id):
        row = self.create(run_id)
        row, intent = self.row(run_id)
        if intent["phase"] != "created" or row["state"] not in ACTIVE:
            return row
        self.deadline(row)
        container = self.engine.container(row["container_id"])
        self.verify(container, row, intent)
        snapshot = json.loads(row["snapshot_json"])
        data = json.dumps(snapshot["configuration"], separators=(",", ":")).encode()
        archive_path = "/containers/" + row["container_id"] + "/archive"
        app_exists = self.engine.request(
            "HEAD", archive_path, params={"path": "/app"}, missing=True
        ) is not None
        archive = io.BytesIO()
        with tarfile.open(fileobj=archive, mode="w") as tar:
            if not app_exists:
                directory_info = tarfile.TarInfo("app")
                directory_info.type = tarfile.DIRTYPE
                directory_info.mode = 0o755
                tar.addfile(directory_info)
            info = tarfile.TarInfo(
                "ringfour-config.json" if app_exists else "app/ringfour-config.json"
            )
            info.size = len(data)
            info.mode = 0o444
            tar.addfile(info, io.BytesIO(data))
        self.engine.request(
            "PUT",
            archive_path,
            params={"path": "/app" if app_exists else "/"},
            content=archive.getvalue(),
        )
        if snapshot.get("development"):
            from .development import snapshot_archive
            try:
                user = self.engine.image(snapshot["image"])["Config"]["User"]
                uid, _, gid = user.partition(":")
                owner, group = int(uid), int(gid or uid)
                with snapshot_archive(self.settings, snapshot["development"]) as (files, entries), tempfile.TemporaryFile(
                    dir=Path(self.settings.db_path).parent
                ) as source:
                    with tarfile.open(fileobj=source, mode="w") as tar:
                        directories = sorted({str(parent) for name in entries for parent in Path(name).parents if str(parent) != "."})
                        for name in directories:
                            entry = tarfile.TarInfo(name)
                            entry.type, entry.mode = tarfile.DIRTYPE, 0o755
                            entry.uid, entry.gid = owner, group
                            tar.addfile(entry)
                        for name, item in sorted(entries.items()):
                            entry = tarfile.TarInfo(name)
                            entry.size, entry.mode = item.file_size, 0o644
                            entry.uid, entry.gid = owner, group
                            with files.open(item) as data:
                                tar.addfile(entry, data)
                    size = source.tell()
                    source.seek(0)
                    self.engine.request(
                        "PUT", archive_path, params={"path": "/workspace"},
                        headers={"Content-Length": str(size)},
                        content=iter(lambda: source.read(65536), b""),
                    )
            except (OSError, ValueError, zipfile.BadZipFile):
                raise EngineError("revision_unavailable") from None
        if self.settings.app_runtime_url:
            from .app_runtime import directory
            user = self.engine.image(snapshot["image"])["Config"]["User"]
            directory(self, row, user)
        if snapshot.get("storage"):
            from . import app_storage
            user = self.engine.image(snapshot["image"])["Config"]["User"]
            app_storage.prepare(self, row, user)
        self.phase(
            run_id, "start"
        )  # Ambiguous HTTP replies can never cause a second start.
        self.fence()
        try:
            self.engine.request("POST", "/containers/" + row["container_id"] + "/start")
        except EngineError as error:
            cause = error.__cause__
            if intent["fixed_endpoint_ports"] and snapshot.get("endpoints") and isinstance(cause, httpx.HTTPStatusError):
                detail = cause.response.text.lower()
                if "port is already allocated" in detail or "address already in use" in detail:
                    current = self.engine.container(row["container_id"])
                    if current and current["State"]["Status"] == "created" and current["State"]["StartedAt"].startswith("0001-"):
                        self.phase(run_id, "created")
                        raise EngineError("endpoint_port_in_use") from error
            raise
        return self.reconcile(run_id)

    def interrupt(self, run_id):
        with closing(connect(self.settings.db_path)) as conn, conn:
            failure = json.dumps(
                {
                    "code": "container_lost",
                    "message": "Container outcome is unknown; no relaunch.",
                    "details": {"retryable": False},
                }
            )
            conn.execute(
                "UPDATE app_runs SET state='interrupted',stdout_sealed=1,stderr_sealed=1,stdout_truncated=1,stderr_truncated=1,failure_json=?,observed_at=?,updated_at=? WHERE run_id=? AND state IN ('accepted','starting','running')",
                (failure, utc_now(), utc_now(), run_id),
            )
        self.phase(run_id, "terminal")
        return self.row(run_id)[0]

    def stop(self, run_id):
        # Do not hold the executor mutex while Docker waits for the container
        # to exit. A stopping App may need that same mutex to snapshot its final
        # artifacts; holding it here deadlocks the App until Docker SIGKILLs it.
        with self.mutex:
            row = self.reconcile(run_id)
            row, intent = self.row(run_id)
            if row["state"] not in ACTIVE:
                return row
            container = self.engine.container(row["container_id"])
            self.verify(container, row, intent)
            with closing(connect(self.settings.db_path)) as conn, conn:
                conn.execute(
                    "UPDATE app_engine_intents SET stop_requested=1 WHERE run_id=?",
                    (run_id,),
                )
            self.fence()

        self.engine.request(
            "POST", "/containers/" + row["container_id"] + "/stop", params={"t": 10}
        )
        with self.mutex:
            return self.reconcile(run_id)

    @serialized
    def remove(self, run_id):
        row, intent = self.row(run_id)
        if (
            row["state"] in ACTIVE
            or not row["stdout_sealed"]
            or not row["stderr_sealed"]
        ):
            raise EngineError("stale_installation")
        container = self.engine.container(row["container_id"])
        if container:
            self.verify(container, row, intent)
            if container["State"]["Running"]:
                raise EngineError("ownership_conflict")
            self.fence()
            self.engine.request("DELETE", "/containers/" + row["container_id"])
        self.phase(run_id, "removed")


async def run_reconciliation(settings, manager):
    while True:
        executor = manager.app_executor
        if executor:
            with closing(connect(settings.db_path)) as conn:
                runs = conn.execute(
                    "SELECT run_id FROM app_engine_intents WHERE phase NOT IN ('removed','terminal')"
                ).fetchall()
            for (run_id,) in runs:
                try:
                    await asyncio.to_thread(executor.reconcile, run_id)
                except EngineError as error:
                    logging.getLogger(__name__).warning(
                        "App reconciliation unavailable: %s", error.code
                    )
        await asyncio.sleep(1)
