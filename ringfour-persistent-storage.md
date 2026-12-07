# Ringfour — Persistent App Storage

## Goal

Give Apps persistent, robot-local working storage and an explicit way to exchange data with other Apps. Reuse Docker volumes and the existing App lifecycle, manifest, installation permissions and Daemon observation mechanisms. No storage service or SDK abstraction is required.

## Storage contract

| Path | Scope | Lifetime / access |
| --- | --- | --- |
| `/data` | App installation on a robot | Persistent; private, read-write |
| `/shared/<name>` | Named volume on a robot | Persistent; explicit read-only or read-write grant |
| `/artifacts/files` | App run | Existing artifact publication mechanism; unchanged |

Private storage is opt-in. Shared volumes can be used to exchange domain data between Apps or avoid duplicating large resources such as model weights. They are not globally public, synchronized between robots or substitutes for Agent-managed maps, places and robot state.

## App declaration

Extend v2 authoring and release manifests with an optional `storage` declaration:

```yaml
storage:
  persistent: true
  shared:
    - name: models
      access: read-only
    - name: object-inventory
      access: read-write
```

This syntax is proposed. An omitted declaration preserves existing App behavior. Validate unique, bounded, safe volume names and the two access values. Do not accept arbitrary paths, host mounts or Docker options. Declarations request access; they do not grant it.

## Daemon and lifecycle

- Create and mount private Docker volumes using the robot, deployment namespace and installation identity. Identify shared volumes by robot, deployment namespace and validated volume name. Verify ownership labels and expected mounts during creation and reconciliation; refuse conflicts.
- Mount only individually authorized shared volumes at their declared paths, enforcing read-only access through the container mount itself. Never mount the entire shared root or expose the Daemon's own state. Preserve the existing non-root container and isolation requirements. Use Daemon-controlled initialization of ownership and permissions so authorized non-root Apps can access their volumes without making them world-writable.
- Preserve data across App stops, new runs, Daemon and robot restarts, upgrades and rollbacks. Do not migrate or overwrite App data automatically; Apps own their data formats and compatibility.
- Retain private volumes after uninstall. Reattaching retained data to a new installation requires explicit authorization and verified ownership; never attach it implicitly by matching an App name. Shared volumes remain independent of App installations and survive grant revocation.
- Support explicit deletion through an authorized operator action. Reject deletion while a volume is mounted by an active App. No implicit cleanup or eviction; re-enrollment into another workspace must not expose old data.
- Fail closed on missing authorization or unavailable storage; surface actionable errors. Keep the existing single-active-App execution model and artifact handling unchanged.

## Studio and permissions

Add minimal installation-level storage controls. An authorized robot operator can create/select a named shared volume and grant the requested read-only or read-write access. Apps cannot create new shared grants themselves. Bind approval to the exact installation and release declaration; require renewed approval for a changed release before granting shared access. Missing or revoked required access prevents a subsequent start. Stop the active run before applying a revocation that affects its mounts.

Report volume names, scope, access, size usage where measurable, and robot free disk space through existing Daemon observations. Distinguish stale/unavailable measurements from zero. Provide minimal authorized controls for deletion of unused volumes; no file-level UI. Do not require hard per-volume quotas in this iteration. Report disk-full failures without deleting user data.

## Acceptance criteria

1. An App writes to `/data`; the file survives a new run, Daemon restart and revision change. Another installation cannot access that volume.
2. App A writes a file to a shared volume; App B reads it in a subsequent run. B's read-only mount rejects writes. An unapproved App cannot access it.
3. Revoked grants and mismatched volume ownership prevent unauthorized mounts. Existing Apps without storage declarations run unchanged.
4. Uninstall retains data; explicitly authorized deletion works only when the volume is unused. A different workspace/deployment cannot inherit the retained data.
5. Studio reports storage allocation/access and measured usage; offline or unavailable readings are clearly marked. Artifact publication and existing run lifecycle tests continue to pass.

## Out of scope

Studio file explorer, Hugging Face model downloads and dedicated Models tab, cloud backup, cross-robot synchronization, dataset management, hard storage quotas and storage SDK. These can build on the same volume contract later.
