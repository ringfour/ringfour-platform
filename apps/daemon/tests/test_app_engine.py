import asyncio
import io
import json
import tarfile
import threading
import uuid
from dataclasses import replace

import httpx
import pytest

from ringfour_daemon import app_engine
from ringfour_daemon.config import Settings
from ringfour_daemon.db import connect, migrate


def uid():
    return str(uuid.uuid4())


class FakeEngine:
    def __init__(self):
        self.containers = {}
        self.volumes = {}
        self.calls = []
        self.fail = None

    def close(self):
        pass

    def image(self, reference):
        return {
            "Id": "sha256:" + "b" * 64,
            "RepoDigests": [reference],
            "Config": {"Entrypoint": ["python", "/app/main.py"], "User": "10001"},
        }

    def network(self):
        return "network-id"

    def owned(self, robot, namespace):
        return [
            {**c, "Labels": c["Config"]["Labels"]}
            for c in self.containers.values()
            if c["Config"]["Labels"].get("eu.ringfour.robot-id") == robot
            and c["Config"]["Labels"].get("eu.ringfour.deployment-namespace")
            == namespace
        ]

    def container(self, identifier):
        return next(
            (
                c
                for name, c in self.containers.items()
                if name == identifier or c["Id"] == identifier
            ),
            None,
        )

    def output(self, identifier):
        return b"output" * 12000, b"error"

    def request(self, method, path, **kwargs):
        self.calls.append((method, path, kwargs))
        if path == "/volumes/create":
            volume = {**kwargs["json"]}
            self.volumes[volume["Name"]] = volume
            return httpx.Response(201, json=volume)
        if path.startswith("/volumes/"):
            name = path.split("/", 2)[2]
            volume = self.volumes.get(name)
            if method == "GET":
                return None if volume is None else httpx.Response(200, json=volume)
            if method == "DELETE":
                if any(mount.get("Source") == name for container in self.containers.values()
                       for mount in container["HostConfig"].get("Mounts", [])):
                    raise app_engine.EngineError("execution_conflict")
                self.volumes.pop(name, None)
                return httpx.Response(204)
        if path == "/system/df":
            return httpx.Response(200, json={"Volumes": [
                {"Name": name, "UsageData": {"Size": 0}} for name in self.volumes
            ]})
        if path == "/containers/create":
            body = kwargs["json"]
            c = {
                "Id": uid().replace("-", ""),
                "Image": body["Image"],
                "HostConfig": body["HostConfig"],
                "Config": body,
                "NetworkSettings": {"Networks": {"apps": {"NetworkID": "network-id"}},
                                    "Ports": {port: [{"HostIp": bindings[0]["HostIp"], "HostPort": bindings[0]["HostPort"] or "32781"}]
                                              for port, bindings in body["HostConfig"].get("PortBindings", {}).items()}},
                "State": {
                    "Status": "created",
                    "Running": False,
                    "StartedAt": "0001-01-01T00:00:00Z",
                },
            }
            self.containers[kwargs["params"]["name"]] = c
        elif path.endswith("/start"):
            c = self.container(path.split("/")[2])
            c["State"].update(
                Status="running", Running=True, StartedAt="2026-11-23T12:00:00Z"
            )
        elif path.endswith("/stop"):
            c = self.container(path.split("/")[2])
            c["State"].update(
                Status="exited",
                Running=False,
                FinishedAt="2026-11-23T12:00:01Z",
                ExitCode=137,
            )
        elif method == "DELETE":
            c = self.container(path.split("/")[2])
            self.containers = {k: v for k, v in self.containers.items() if v is not c}
        if self.fail == path:
            raise app_engine.EngineError()
        return httpx.Response(201)


@pytest.fixture
def setup(tmp_path, request):
    db = str(tmp_path / "daemon.db")
    migrate(db)
    robot, ns, installation, run, operation = [uid() for _ in range(5)]
    image = "registry.example.com/apps/check@sha256:" + "a" * 64
    options = getattr(request, "param", {})
    snapshot = {"image": image, "configuration": {"sample_count": 2},
                "configuration_environment": {"SAMPLE_COUNT": "2", "APP_READY": "false"},
                "endpoints": ([{"name": "dashboard", "port": 7860, "protocol": "http"}]
                              if options is True or isinstance(options, dict) and options.get("endpoints") else [])}
    if isinstance(options, dict) and options.get("storage"):
        snapshot["storage"] = options["storage"]
    with connect(db) as c:
        c.execute(
            "INSERT INTO device_identity VALUES (1,?,?,?,?)",
            (robot, uid(), "http://platform", uid()),
        )
        c.execute(
            "INSERT INTO device_deployment_namespace VALUES (1,?,?)",
            (ns, "2026-11-23T12:00:00Z"),
        )
        c.execute(
            "INSERT INTO device_operations VALUES (?,?,'app.start',1,'{}','accepted',?,?,NULL)",
            (operation, robot, "2099-01-01T00:00:00Z", "2026-11-23T12:00:00Z"),
        )
        c.execute(
            "INSERT INTO app_installations(installation_id,robot_id,app_id,updated_at) VALUES (?,?,?,?)",
            (installation, robot, uid(), "2026-11-23T12:00:00Z"),
        )
        c.execute(
            "INSERT INTO app_runs(run_id,installation_id,robot_id,operation_id,app_id,revision_id,image_digest,configuration_revision_id,snapshot_json,state,requested_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,'accepted',?,?)",
            (
                run,
                installation,
                robot,
                operation,
                uid(),
                uid(),
                image,
                uid(),
                json.dumps(snapshot),
                "2026-11-23T12:00:00Z",
                "2026-11-23T12:00:00Z",
            ),
        )
    settings = Settings(
        db_path=db,

        apps_enabled=True,
        app_network="apps",
        agent_uri="ws://agent:10101",
    )
    fake = FakeEngine()
    executor = app_engine.Executor(settings, fake).open()
    yield executor, fake, run
    executor.close()


def test_writer_fence_and_replacement_keeps_exact_container_and_no_second_start(setup):
    executor, engine, run = setup
    with pytest.raises(app_engine.EngineError, match="ownership_conflict"):
        app_engine.Executor(executor.settings, FakeEngine()).open()
    row = executor.start(run)
    assert row["state"] == "running"
    original = row["container_id"]
    executor.close()
    replacement = app_engine.Executor(executor.settings, engine).open()
    try:
        assert replacement.start(run)["container_id"] == original
        assert sum(p.endswith("/start") for _, p, _ in engine.calls) == 1
        assert replacement.stop(run)["state"] == "stopped"
        row, _ = replacement.row(run)
        assert row["stdout_sealed"] == row["stderr_sealed"] == 1
        assert row["stdout"] == b"output" * 10922 + b"outp"
        replacement.remove(run)
        assert len(engine.containers) == 0
        assert replacement.start(run)["state"] == "stopped"
    finally:
        replacement.close()


def test_lost_create_reply_adopts_one_and_lost_start_reply_does_not_repeat(setup):
    executor, engine, run = setup
    engine.fail = "/containers/create"
    with pytest.raises(app_engine.EngineError):
        executor.create(run)
    engine.fail = None
    row = executor.create(run)
    assert len(engine.containers) == 1
    assert row["state"] == "accepted"
    engine.fail = "/containers/" + row["container_id"] + "/start"
    with pytest.raises(app_engine.EngineError):
        executor.start(run)
    engine.fail = None
    assert executor.start(run)["state"] == "running"
    assert sum(p.endswith("/start") for _, p, _ in engine.calls) == 1


def test_ambiguous_start_with_created_or_missing_container_is_interrupted(setup):
    executor, engine, run = setup
    executor.create(run)
    executor.phase(run, "start")
    assert executor.start(run)["state"] == "interrupted"
    assert not any(p.endswith("/start") for _, p, _ in engine.calls)


def test_missing_after_confirmed_start_never_relaunches(setup):
    executor, engine, run = setup
    executor.start(run)
    engine.containers.clear()
    result = executor.start(run)
    assert (
        result["state"] == "interrupted"
        and result["exit_code"] is None
        and result["ended_at"] is None
    )
    assert sum(p == "/containers/create" for _, p, _ in engine.calls) == 1


def test_wrong_owner_network_image_or_recorded_id_refuses_mutation(setup):
    executor, engine, run = setup
    row = executor.create(run)
    c = engine.container(row["container_id"])
    for key, new in [("Image", "foreign-image"), ("Id", "foreign-id")]:
        old = c[key]
        c[key] = new
        with pytest.raises(app_engine.EngineError, match="ownership_conflict"):
            executor.start(run)
        c[key] = old
    label = "eu.ringfour.installation-id"
    old = c["Config"]["Labels"][label]
    c["Config"]["Labels"][label] = uid()
    with pytest.raises(app_engine.EngineError, match="ownership_conflict"):
        executor.start(run)
    c["Config"]["Labels"][label] = old
    c["NetworkSettings"]["Networks"]["apps"]["NetworkID"] = "foreign"
    with pytest.raises(app_engine.EngineError, match="ownership_conflict"):
        executor.start(run)
    assert not any(p.endswith(("/start", "/stop")) for _, p, _ in engine.calls)


def test_configuration_is_copied_when_image_has_no_app_directory(setup):
    executor, engine, run = setup
    request = engine.request

    def request_without_app(method, path, **kwargs):
        if method == "HEAD" and kwargs.get("params") == {"path": "/app"}:
            return None
        return request(method, path, **kwargs)

    engine.request = request_without_app
    assert executor.start(run)["state"] == "running"
    upload = next(kwargs for method, path, kwargs in engine.calls
                  if method == "PUT" and path.endswith("/archive"))
    assert upload["params"] == {"path": "/"}
    with tarfile.open(fileobj=io.BytesIO(upload["content"])) as archive:
        directory, config = archive.getmembers()
        assert directory.name == "app" and directory.isdir()
        assert (directory.uid, directory.gid, directory.mode) == (0, 0, 0o755)
        assert config.name == "app/ringfour-config.json"
        assert (config.uid, config.gid, config.mode) == (0, 0, 0o444)


def test_policy_has_no_entrypoint_bind_privileges_or_credentials(setup):
    executor, engine, run = setup
    executor.create(run)
    body = engine.calls[0][2]["json"]
    host = body["HostConfig"]
    assert "Cmd" not in body and "Entrypoint" not in body
    assert (
        not host.get("Privileged") and not host.get("Binds") and not host.get("PidMode")
    )
    assert host["CapDrop"] == ["ALL"]
    assert {"Memory", "MemorySwap", "NanoCpus", "PidsLimit"}.isdisjoint(host)
    assert host["IpcMode"] == "private"
    assert host["Tmpfs"] == {"/dev/shm": "rw,nosuid,nodev,noexec,mode=1777,size=100%"}
    assert all("TOKEN" not in e and "SOCKET" not in e for e in body["Env"])
    with pytest.raises(app_engine.EngineError):
        executor.remove(run)


def test_create_injects_only_the_frozen_configuration_environment(setup):
    executor, engine, run = setup
    executor.create(run)
    env = engine.calls[0][2]["json"]["Env"]
    assert "SAMPLE_COUNT=2" in env
    assert "APP_READY=false" in env
    assert "PATH=anything" not in env
    assert "RINGFOUR_APP_CONFIG=false" not in env


@pytest.mark.parametrize("setup", [{"storage": {"persistent": True, "shared": [
    {"name": "models", "access": "read-only"},
    {"name": "inventory", "access": "read-write"},
]}}], indirect=True)
def test_private_and_shared_storage_mounts_survive_runs_and_reject_tampering(setup):
    executor, engine, run = setup
    from ringfour_daemon import app_storage

    with connect(executor.settings.db_path) as conn:
        installation = conn.execute("SELECT installation_id FROM app_runs WHERE run_id=?", (run,)).fetchone()[0]
    created = executor.create(run)
    container = engine.container(created["container_id"])
    mounts = {mount["Target"]: mount for mount in container["HostConfig"]["Mounts"]}
    assert set(mounts) == {"/data", "/shared/models", "/shared/inventory"}
    assert mounts["/data"]["ReadOnly"] is False
    assert mounts["/shared/models"]["ReadOnly"] is True
    assert mounts["/shared/inventory"]["ReadOnly"] is False
    assert container["HostConfig"]["GroupAdd"] == [str(app_storage.GROUP_ID)]
    assert all(value["Driver"] == "local" for value in engine.volumes.values())
    assert executor.start(run)["state"] == "running"
    assert sum(path.endswith("/archive") for method, path, _ in engine.calls if method == "PUT") == 3
    mounts["/shared/models"]["ReadOnly"] = False
    with pytest.raises(app_engine.EngineError, match="ownership_conflict"):
        executor.reconcile(run)
    mounts["/shared/models"]["ReadOnly"] = True
    private = mounts["/data"]["Source"]
    engine.volumes[private]["Labels"]["eu.ringfour.installation-id"] = uid()
    with pytest.raises(app_engine.EngineError, match="ownership_conflict"):
        executor.reconcile(run)
    engine.volumes[private]["Labels"]["eu.ringfour.installation-id"] = installation
    executor.stop(run)
    executor.remove(run)
    assert private in engine.volumes


def test_storage_volume_identity_is_namespaced(setup):
    executor, engine, run = setup
    from ringfour_daemon import app_storage

    first = app_storage.ensure_volume(executor, "shared", "models")
    assert first in engine.volumes
    labels = engine.volumes[first]["Labels"]
    assert labels["eu.ringfour.robot-id"] == executor.identity["robot_id"]
    assert labels["eu.ringfour.deployment-namespace"] == executor.identity["deployment_namespace"]
    with pytest.raises(app_engine.EngineError, match="ownership_conflict"):
        app_storage.ensure_volume(executor, "shared", "../models")
    with pytest.raises(app_engine.EngineError, match="ownership_conflict"):
        app_storage.ensure_volume(executor, "private", run, uid())


def test_storage_report_retries_same_durable_body_after_network_failure(setup):
    from ringfour_daemon import app_storage

    executor, engine, _ = setup
    robot = executor.identity["robot_id"]
    namespace = executor.identity["deployment_namespace"]
    volume_id = uid()
    seen = []

    def handler(request):
        if request.method == "GET":
            seen.append("work")
            return httpx.Response(200, json={
                "robot_id": robot, "deployment_namespace": namespace,
                "volumes": [{"id": volume_id, "scope": "shared", "name": "models",
                             "installation_id": None, "state": "pending"}],
            })
        report = json.loads(request.content)
        seen.append(report)
        if len([item for item in seen if isinstance(item, dict)]) == 1:
            return httpx.Response(503)
        return httpx.Response(200, json={
            "report_id": report["report_id"], "report_sequence": report["report_sequence"],
            "received_at": report["observed_at"],
        })

    async def verify():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler), base_url="http://platform") as client:
            app_storage._next_sync = 0
            with pytest.raises(httpx.HTTPStatusError):
                await app_storage.sync(executor.settings, executor, client)
            with connect(executor.settings.db_path) as conn:
                assert conn.execute("SELECT COUNT(*) FROM app_storage_outbox WHERE acknowledged_at IS NULL").fetchone()[0] == 1
            app_storage._next_sync = 0
            await app_storage.sync(executor.settings, executor, client)

    asyncio.run(verify())
    assert seen[0] == "work"
    assert seen[1] == seen[2]
    assert len(seen) == 3
    assert seen[1]["volumes"][0]["state"] == "available"
    assert any("models" in name for name in engine.volumes)
    with connect(executor.settings.db_path) as conn:
        assert conn.execute("SELECT COUNT(*) FROM app_storage_outbox WHERE acknowledged_at IS NOT NULL").fetchone()[0] == 1


def test_real_http_protocol_platform_and_pull_error_stream(tmp_path):
    settings = Settings(db_path=str(tmp_path / "unused"), )
    requests = []

    def handler(request):
        requests.append(request)
        if request.url.path == "/v1.46/info":
            return httpx.Response(
                200, json={"OSType": "linux", "Architecture": "aarch64"}
            )
        return httpx.Response(200, text='{"error":"disk full"}\n')

    engine = app_engine.Engine(settings, httpx.MockTransport(handler))
    try:
        assert engine.platform().architecture == "arm64"
        with pytest.raises(app_engine.EngineError, match="storage_unavailable"):
            engine.pull(
                {
                    "image": "example.com/a@sha256:" + "a" * 64,
                    "os": "linux",
                    "architecture": "arm64",
                },
                {"kind": "bearer", "token": "secret"},
            )
        assert requests[-1].url.path == "/v1.46/images/create"
        assert "secret" not in str(requests[-1].url)
    finally:
        engine.close()


def test_fast_exit_preserves_output_and_terminal_replay(setup):
    executor, engine, run = setup
    row = executor.create(run)
    c = engine.container(row["container_id"])
    c["State"].update(
        Status="exited",
        Running=False,
        StartedAt="2026-11-23T12:00:00Z",
        FinishedAt="2026-11-23T12:00:01Z",
        ExitCode=0,
    )
    result = executor.reconcile(run)
    assert result["state"] == "succeeded" and result["stdout_sealed"] == 1
    assert executor.stop(run)["state"] == "succeeded"
    assert not any(p.endswith(("/stop", "/start")) for _, p, _ in engine.calls)


def test_stop_releases_executor_mutex_while_waiting_for_container(setup):
    executor, engine, run = setup
    executor.start(run)
    stop_entered = threading.Event()
    finish_stop = threading.Event()
    original_request = engine.request

    def delayed_request(method, path, **kwargs):
        if path.endswith("/stop"):
            stop_entered.set()
            assert finish_stop.wait(2)
        return original_request(method, path, **kwargs)

    engine.request = delayed_request
    result = []
    worker = threading.Thread(target=lambda: result.append(executor.stop(run)))
    worker.start()
    assert stop_entered.wait(2)
    # Runtime artifact snapshots take this lock while Docker waits for the App.
    with executor.mutex:
        assert executor.row(run)[0]["state"] == "running"
    finish_stop.set()
    worker.join(2)
    assert not worker.is_alive()
    assert result[0]["state"] == "stopped"


def test_duplicate_owner_matches_and_conflicting_name_are_never_adopted(setup):
    import copy

    executor, engine, run = setup
    row = executor.create(run)
    original = engine.container(row["container_id"])
    duplicate = copy.deepcopy(original)
    duplicate["Id"] = "second"
    engine.containers["extra"] = duplicate
    with pytest.raises(app_engine.EngineError, match="ownership_conflict"):
        executor.start(run)
    engine.containers.pop("extra")
    original["Config"]["Labels"]["eu.ringfour.run-id"] = uid()
    with pytest.raises(app_engine.EngineError, match="ownership_conflict"):
        executor.stop(run)


def test_expired_start_does_not_create_and_log_rotation_preserves_durable_prefix(setup):
    executor,engine,run=setup
    with connect(executor.settings.db_path) as conn:
        conn.execute("UPDATE device_operations SET deadline_at='2000-01-01T00:00:00Z'")
    with pytest.raises(app_engine.EngineError,match='deadline_exceeded'):executor.start(run)
    assert engine.calls==[]
    with connect(executor.settings.db_path) as conn:
        conn.execute("UPDATE device_operations SET deadline_at='2099-01-01T00:00:00Z'")
    original=executor.start(run)
    engine.output=lambda identifier:(b'rotated',b'changed')
    result=executor.reconcile(run)
    assert result['stdout']==original['stdout'] and result['stdout_truncated']==1
    assert result['stderr']==original['stderr'] and result['stderr_truncated']==1


def test_development_snapshot_requires_a_development_image_before_creating_container(setup, monkeypatch):
    executor, engine, run = setup
    original_image = engine.image
    def ordinary_image(reference):
        value = original_image(reference)
        value["Config"]["Labels"] = None
        return value
    monkeypatch.setattr(engine, "image", ordinary_image)
    original_row = executor.row
    def development_row(run_id):
        row, intent = original_row(run_id)
        snapshot = json.loads(row["snapshot_json"])
        snapshot["development"] = {"session_id": uid(), "generation": 1,
            "archive_sha256": "sha256:" + "a" * 64, "expires_at": "2099-01-01T00:00:00Z"}
        return row | {"snapshot_json": json.dumps(snapshot)}, intent
    monkeypatch.setattr(executor, "row", development_row)
    with pytest.raises(app_engine.EngineError,match='revision_unavailable'):
        executor.create(run)
    assert not engine.containers


@pytest.mark.parametrize("setup", [True], indirect=True)
@pytest.mark.parametrize("address", [None, "192.168.1.42"])
def test_declared_lan_endpoint_uses_fixed_port_and_survives_recovery(setup, address):
    executor, engine, run = setup
    if address is not None:
        executor.settings = replace(executor.settings, app_lan_address=address)
    expected_address = address or "0.0.0.0"
    row = executor.start(run)
    create = next(call[2]["json"] for call in engine.calls if call[1] == "/containers/create")
    assert create["ExposedPorts"] == {"7860/tcp": {}}
    assert create["HostConfig"]["PortBindings"] == {"7860/tcp": [{"HostIp": expected_address, "HostPort": "7860"}]}
    with connect(executor.settings.db_path) as conn:
        endpoints = json.loads(conn.execute("SELECT endpoints_json FROM app_runs WHERE run_id=?", (run,)).fetchone()[0])
    assert endpoints[0]["host_port"] == 7860
    assert endpoints[0]["host_ip"] == expected_address
    replacement = app_engine.Executor(executor.settings, engine)
    replacement.lock = executor.lock
    replacement.identity = executor.identity
    assert replacement.reconcile(run)["state"] == "running"
    container = engine.container(row["container_id"])
    container["HostConfig"]["PortBindings"]["9999/tcp"] = [{"HostIp": "0.0.0.0", "HostPort": "9999"}]
    with pytest.raises(app_engine.EngineError, match="ownership_conflict"):
        replacement.reconcile(run)
    container["HostConfig"]["PortBindings"].pop("9999/tcp")
    assert executor.stop(run)["state"] == "stopped"
    with connect(executor.settings.db_path) as conn:
        assert conn.execute("SELECT endpoints_json FROM app_runs WHERE run_id=?", (run,)).fetchone()[0] == "[]"


@pytest.mark.parametrize("setup", [True], indirect=True)
def test_legacy_allocated_endpoint_survives_recovery(setup):
    executor, engine, run = setup
    row = executor.start(run)
    with connect(executor.settings.db_path) as conn:
        conn.execute("UPDATE app_engine_intents SET fixed_endpoint_ports=0 WHERE run_id=?", (run,))
    container = engine.container(row["container_id"])
    container["HostConfig"]["PortBindings"]["7860/tcp"][0]["HostPort"] = ""
    container["NetworkSettings"]["Ports"]["7860/tcp"][0]["HostPort"] = "32781"
    recovered = executor.reconcile(run)
    assert recovered["state"] == "running"
    assert json.loads(recovered["endpoints_json"])[0]["host_port"] == 32781


@pytest.mark.parametrize("setup", [True], indirect=True)
def test_occupied_fixed_port_leaves_container_unstarted(setup, monkeypatch):
    executor, engine, run = setup
    request = engine.request

    def refuse_start(method, path, **kwargs):
        if path.endswith("/start"):
            response = httpx.Response(500, request=httpx.Request(method, "http://engine" + path),
                                      json={"message": "port is already allocated"})
            try:
                response.raise_for_status()
            except httpx.HTTPStatusError as error:
                raise app_engine.EngineError() from error
        return request(method, path, **kwargs)

    monkeypatch.setattr(engine, "request", refuse_start)
    with pytest.raises(app_engine.EngineError, match="endpoint_port_in_use"):
        executor.start(run)
    row, intent = executor.row(run)
    assert intent["phase"] == "created"
    assert row["started_at"] is None


@pytest.mark.parametrize("setup", [True], indirect=True)
def test_lan_address_change_stops_old_binding(setup):
    executor, _engine, run = setup
    executor.settings = replace(executor.settings, app_lan_address="192.168.1.42")
    executor.start(run)
    executor.settings = replace(executor.settings, app_lan_address="192.168.1.43")
    assert executor.reconcile(run)["state"] == "stopped"
    with connect(executor.settings.db_path) as conn:
        assert conn.execute("SELECT endpoints_json FROM app_runs WHERE run_id=?", (run,)).fetchone()[0] == "[]"

@pytest.mark.parametrize("setup", [True], indirect=True)
def test_lan_address_change_before_start_removes_unstarted_container(setup):
    executor, engine, run = setup
    executor.settings = replace(executor.settings, app_lan_address="192.168.1.42")
    executor.create(run)
    executor.settings = replace(executor.settings, app_lan_address="192.168.1.43")
    assert executor.reconcile(run)["state"] == "interrupted"
    assert not engine.containers
    assert not any(path.endswith("/start") for _, path, _ in engine.calls)

@pytest.mark.parametrize("setup", [True], indirect=True)
def test_lan_publish_failure_does_not_start_unconfirmed_container(setup):
    executor, engine, run = setup
    executor.settings = replace(executor.settings, app_lan_address="192.168.1.42")
    engine.fail = "/containers/create"
    with pytest.raises(app_engine.EngineError, match="endpoint_publish_failed"):
        executor.create(run)
    assert not any(path.endswith("/start") for _, path, _ in engine.calls)
