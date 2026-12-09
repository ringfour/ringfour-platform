# App authoring and publication

`app.yaml` is the editable App authoring file. Existing projects may keep
`app.json`. Use one file per project. The file contains metadata, capabilities, configuration,
editable target repositories, explicit Dockerfile and source-file allowlist,
and a checksum-pinned local wheel bundle. It is not publication input.
`app.manifest.json` follows the selected manifest version and contains concrete image digests.
Authoring schema v2 remains additive: v1 files and published releases continue
to validate unchanged. Select `"schema_version": 2` to declare startup
environment mappings or live settings.

Configuration fields may use `string`, `integer`, bounded finite `number`, or
`boolean`. Numbers are IEEE-754 binary64 values with absolute value at most
9,007,199,254,740,991; canonical JSON uses shortest round-trip decimal
notation. NaN, infinities, overflow, underflow, booleans and strings are not
accepted as numbers.

`ringfour-cli scaffold [DIRECTORY]` clones a minimal App with a configurable
greeting, a development image target and a release target. The default directory
is `my-ringfour-app`. Run `ringfour-cli app validate .` from the checkout after
editing `app.yaml`. See the [CLI guide](../apps/cli/README.md#clone-a-starter-app)
for local and mirrored template repositories.

## Independent App toolchain

A schema v2 App may declare an exact SDK release wheel and an Agent minimum in
`app.yaml`:

```yaml
toolchain:
  protocol: 1
  sdk:
    version: "1.0.0"
    sha256: "<wheel SHA-256 from the SDK release>"
  agent:
    min_version: "1.0.0"
```

Use `ringfour-cli sdk-release 1.0.0` to find the wheel checksum after that
release is published. The CLI verifies the GitHub Release checksum list and
pinned wheel, caches versions side by side and checks the SDK's wire protocol.
A configured Dockerfile must copy `sdk-wheel/*.whl` from the staged build
context and install that wheel after its other Python dependencies. The CLI
checks the image's installed SDK version and protocol before recording a build.
For example, add these steps after the dependency installation:

```dockerfile
COPY sdk-wheel/*.whl /tmp/sdk-wheel/
RUN python -m pip install --no-deps /tmp/sdk-wheel/*.whl
```

If the Dockerfile uses `.dockerignore`, allow `sdk-wheel/` into its build
context. The App build command stages the verified wheel in that directory.
Pin transitive dependencies in the App's Dockerfile or lock file. The published
OCI image keeps those exact bytes.

The Daemon compares an Agent minimum with a fresh reported Agent version before
installation and each start. Older Agents with no version report are incompatible
with an App that declares a minimum. The shared Agent is updated through the
operator's maintenance process.

Studio also compares that fresh Agent version with the Platform API's
latest published Agent GitHub Release. The API caches the release lookup and
shows an unknown available version if GitHub cannot be reached. An operator
may set `Apps:RecommendedAgentVersion` to override the feed with a reviewed
release. Being behind this recommendation only shows an update notice; it does not
block an App whose declared minimum is met. If the Agent does not report a
version or the inventory is unavailable, Studio shows an unknown update state;
a reported protocol mismatch is incompatible.
The robot owner or integrator retains Agent lifecycle and ROS configuration.

The Daemon update notice uses the latest complete Platform GitHub Release.
That release publishes `daemon-version.txt` alongside its digest-pinned image;
`Apps:RecommendedDaemonVersion` remains an operator override. Older Platform
releases without the version asset show an unknown available Daemon version.
For private GitHub repositories, configure the Platform API's
`ReleaseVersions:GitHubToken` with a read-only GitHub token; the environment
variable form is `ReleaseVersions__GitHubToken`. The local Compose file and
new Platform release bundle map `RELEASE_VERSIONS_GITHUB_TOKEN` to that setting.
Public releases need no token.

`app init PATH --app-key KEY` extracts the one Robot
Check template from a versioned checksum-pinned archive, then applies the selected
identity. A registry repository can be supplied with `--repository` or added to
`app.yaml` before publication. Local builds do not use a registry. The standalone
example repository owns the source. The CLI packages a
release pointer, not a divergent template copy. Local archives are transferable;
no sibling checkout or public feed is required to consume them.

`app validate PATH` checks authoring JSON, duplicate keys/Unicode/safe integers,
manifest semantics, configuration schema/defaults, unique targets and safe explicit
source paths. `--manifest FILE` checks a finalized manifest and rejects mutable
tags. No remote schemas are fetched and no defaults silently change input.

`app build PATH --wheels BUNDLE` stages only declared regular files plus verified
wheel inputs, then builds one loaded image per platform using Docker Buildx.
Run `ringfour-cli app bundle fetch PATH` first to install the exact bundle pinned
in `app.yaml` from a Platform release. The CLI verifies the release archive and
the bundle's manifest checksum before using it. `--wheels` accepts an existing
verified bundle directory when the release archive is unavailable.
Credentials, context/state files, `.env`, symlinks and engine options never become
implicit build inputs. Images use the Dockerfile's plain entrypoint. Results in
`.ringfour/build.json` bind source fingerprint and local image IDs, not just tags.
Adding a registry repository after a local build does not require rebuilding the
image; `app publish` requires the repository and pushes the image there.

These identifiers answer different questions: `source_fingerprint` binds the
authoring document and declared build inputs; Docker `image_id` / published OCI
digest identifies image bytes; API `manifest_digest` identifies the canonical
immutable release manifest, including display metadata. A display-name change
can therefore keep the same image digest while producing a different manifest
digest. Release metadata is immutable: increment `release` in `app.yaml` before
publishing a changed name or description. The Store name changes when the new
listed release is successfully published. Existing runs retain their frozen
manifest and image references.

`app publish PATH [--org UUID] [--visibility listed|unlisted]` defaults to
private (`unlisted`). `listed` means public Hub discovery and is reserved
for the configured Ringfour publisher organization. The CLI prints the workspace,
App, release and visibility before submission; public publication requires an
interactive confirmation or `--yes`. Automation supplies an explicit visibility
and pass `--yes` when using `--verbose` to publish a listed release. The server enforces this entitlement independently.
The command uses Docker's normal
registry login, verifies the unchanged build inputs/local IDs, pushes images,
resolves/validates concrete remote digest/platform/config, and freezes the release
before calling the publication API. API credentials stay in the existing Auth0 keyring flow.
Registry success followed by API failure retains the same frozen manifest and
stable request key. Different source content at an already frozen release requires
an explicit version bump. Prior release files are immutable; output may be inspected
after refresh. `--manifest FILE` publishes independently prepared immutable images
without requiring a local build. API metadata is published last.

Use `--verbose` for full JSON results on supported commands. Existing scripts may also use `--json`.
Offline validation requires neither login nor running services. Build/publish never
reload Platform or virtual stacks. Installation and start are separate operations.

The pinned Robot Check v0.2.0 template takes a startup `sample_count` from
1 to 20 (default 20) and a live `sample_interval_ms` from 100 to 5000
(default 1000). It reads IMU samples through the SDK, writes structured output,
and uses the configured runtime services for Logbook entries and a published
`summary.json` artifact. The Daemon supplies startup configuration at
`RINGFOUR_APP_CONFIG`. In authoring v2, `configuration.environment` may map
declared startup keys to literal environment variables, for example
`"SAMPLE_COUNT": "sample_count"`. Names must be unique, match the uppercase
environment-name pattern, and cannot use `RINGFOUR_`, `PATH`, `LD_*`,
`PYTHONPATH` or `PYTHONHOME`. Values are passed literally; mappings cannot
change the container command, entrypoint, mounts, devices, ports or network.
Agent address comes from `RINGFOUR_AGENT_URL`.

Optional `runtime_settings` declares a second flat object with `schema` and
`defaults`. Use `ringfour_runtime.settings` to validate and apply a complete
object, then acknowledge it from the App. Startup configuration is supplied
when a process starts; live settings can target that exact running process.
Initial live settings must be acknowledged before behavior that depends on
them. Device delivery is at least once, so handlers should make effects
idempotent. `SettingsRejected` takes a bounded safe reason; validation errors
must never be treated as applied values. Live settings are ordinary retained
configuration and Logbook data, not secret storage. Values are limited to the
closed, flat string/integer/number/boolean schema subset, up to 32 keys and
16 KiB runtime messages. `number` means finite IEEE-754 binary64, bounded to
±9,007,199,254,740,991 and serialized with shortest round-trip decimal form.
NaN, infinities, overflow, underflow, boolean/string coercion are rejected.
See [App runtime](apps-runtime.md) and the
[runtime package guide](../packages/python-runtime/README.md) for recovery,
acknowledgement and helper usage.

Published artifacts are immutable outputs. The per-run artifact directory is
a publication source. Use persistent storage for working files that must
survive a run.

## Robot-local storage

In a v2 `app.yaml`, request private storage and named shared volumes:

```yaml
storage:
  persistent: true
  shared:
    - name: models
      access: read-only
    - name: object-inventory
      access: read-write
```

`persistent: true` mounts a private, read-write volume at `/data`. Its data
belongs to this installation on this robot and remains after uninstall. A new
installation does not inherit it. Omit `storage` to keep the existing stateless
behavior. A v2 App can request up to eight shared volumes. Names are unique,
lowercase, at most 32 characters, and contain letters, digits and internal
hyphens. The App sees each shared volume at `/shared/<name>`. Shared volumes
stay on one robot and are not synchronized across robots.

A declaration does not approve access. In Studio, open the robot installation,
create each requested shared volume, then select **Approve access** for the
installed release. Approval binds the installation, exact release, name and
read-only or read-write mode. A changed release needs its own approval. Missing
or revoked access prevents a start. Stop the App before revoking a grant.
Docker enforces a read-only mount for `read-only` access. Do not rely on file
permissions alone to protect data from a read-write App.

The robot's **App storage** section reports volumes and permits deletion after
all grants are revoked and the robot has no active App run. Deletion permanently
removes the data. Usage and free disk show **Unavailable** when the Daemon
cannot measure them, and mark old measurements as stale. Disk-full errors do
not remove stored data. Apps own their storage format across upgrades and
rollbacks; Ringfour does not migrate files.

### Publish to the managed App registry

Use `ringfour-cli app push .` on Platform deployments with the managed registry
enabled. The command builds the declared targets and obtains the repository
from Ringfour. The local `targets[].repository` field is only needed for the
legacy external-registry flow. The API verifies image digests and sizes before
creating a deployable revision.

## App banners

With `schema_version: 2`, set `display.banner` to a PNG, JPEG, or WebP data URL.
The image can be up to 24 KiB before base64 encoding. Use a wide image for the
Studio header. To encode a WebP file, run this from the App directory:

```sh
printf 'data:image/webp;base64,'
base64 < banner.webp | tr -d '\r\n'
printf '\n'
```

Paste the printed URL into `display.banner` in `app.yaml`. Run
`ringfour-cli app validate .` before publishing. Changing the banner requires
a new App release. The new release can reuse the same image digest.

## LAN HTTP endpoints

Manifest v2 Apps may declare HTTP services in `app.yaml`:

```yaml
endpoints:
  - name: dashboard
    port: 7860
    protocol: http
```

Names and TCP container ports must be unique; ports are 1–65535. The App should
bind its HTTP listener to `0.0.0.0` in its container. WebSocket upgrades use the
same HTTP endpoint. The release manifest freezes its declarations. Starting
the App publishes those endpoints automatically on the same host port numbers.
Studio shows the observed binding in the App header while the run is active.
No Ringfour authentication or TLS is added to the App's
HTTP server; Apps needing authentication must implement it. Remote access is not
provided.
