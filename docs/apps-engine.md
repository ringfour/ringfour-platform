# App engine ownership

The Docker Engine REST API is pinned to
v1.46 and accessed with the existing locked httpx client over an operator-provided
Unix socket. API reference: https://docs.docker.com/reference/api/engine/version/v1.46/.
No TCP engine, implicit context selection or engine socket in an App is supported.

`RINGFOUR_APPS_ENABLED=true` enables the independent App engine readiness check
and durable writer lock beside the SQLite database. `RINGFOUR_ENGINE_SOCKET` defaults to /var/run/docker.sock;
`RINGFOUR_APP_NETWORK` and `RINGFOUR_AGENT_URI` are owner settings. The deployment
operator supplies the socket mount and supplementary socket group; never chmod
or restart infrastructure automatically. Engine OS/architecture come from /info,
not the Daemon process. Native facts remain operator verified.

A lifetime nonblocking flock fences the enrolled database/namespace. Every engine
mutation requires that fence and verifies the current persisted enrollment. Run
intent is committed before create; deterministic names and all four ownership
labels bind robot, namespace, installation and run. Inspect verifies exact image
ID and network before start/stop/remove. Conflicting names, foreign labels and
multiple matches fail without mutation. Socket administrators remain trusted.

SQLite migration 0017 records create/start boundaries and stop intent independently
of observed app_runs. A lost create reply can adopt one exactly matching container.
A persisted start intent is never blindly retried: observed running/exited can be
reattached; created/absent after ambiguous start is interrupted. Replacement never
relaunches possibly started work. A missing definitely unstarted container may be
created using the same intent. Terminal output is durably bounded at 64 KiB per
stream and sealed before optional exact-container removal. No image/volume prune.

Owner policy fixes a nonprivileged, non-root workload, root-owned application files,
private PID and IPC namespaces, dropped capabilities, no-new-privileges, bounded
logs, and one owner network. App containers use the Docker host’s available
CPU and memory, including host-sized private shared memory. The immutable image supplies ENTRYPOINT; no command or
entrypoint override, socket, credentials or host bind is accepted. Configuration
is copied as a read-only file into the root-owned application directory before start.
The Daemon sets the Agent URL, configuration path and bound runtime URLs/tokens.
For v2 Apps it also injects validated startup values declared in
`configuration.environment`. The Daemon supplies run-scoped credentials and an owner-labeled
artifact volume; see [App runtime](apps-runtime.md). Install preparation pulls and inspects images. Only a run may create and start a workload. See [hosted runs](apps-runs.md) for dispatch.

The optional v2 storage declaration adds Daemon-owned local Docker volumes.
The name and labels bind each private volume to the robot, deployment namespace
and installation; a shared volume binds to the robot, namespace and declared
name. The frozen run snapshot contains only granted mounts. The Daemon verifies
labels, mount targets and access modes before adopting an existing container.
Its durable storage outbox retries volume observations after network loss.
Unused volumes are removed only after an operator requests deletion; Engine
mount checks reject deletion while a container uses the volume. A new workspace
or enrollment namespace cannot claim an older volume. The engine socket remains
exclusive to the Daemon.

## App LAN endpoints

App manifest v2 may declare up to 16 named HTTP container ports. Each name and
port must be unique. Apps must listen on `0.0.0.0` inside their container to
serve other LAN clients. The installation's `lan_enabled` setting is off by
default and can be changed by a workspace operator only while the installation
has no active run and only for an installed release with declarations. Installing
a different release clears the approval. The start snapshot freezes the approved
declarations.

Docker binds approved ports on all IPv4 interfaces (`0.0.0.0`) by default.
Set `RINGFOUR_APP_LAN_ADDRESS` on the Daemon to restrict publishing to a
specific interface address. For the virtual stack, set the override in
`../ringfour-virtual/.env`.
Docker allocates a host port for each approved `port/tcp` binding. Studio
shows that port and, for a wildcard binding, prompts you to use the robot’s
IP address. A specific binding address appears as a URL. An address override
changes stop an active endpoint run and clear its observation. No host networking,
router configuration, remote tunnel, or TLS is provided. The operator must
restrict access with robot network and Docker forwarding firewall rules. Anyone
who can reach the LAN address can call an App endpoint; Apps needing authentication
must implement it themselves. Studio permission checks only protect publishing
and metadata, not LAN requests.
