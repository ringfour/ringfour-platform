---
title: Command reference
description: Find Ringfour CLI commands for workspaces, robots, Apps, and releases.
---

# Command reference

Run `ringfour-cli --help` or append `--help` to a command for its installed options. App commands return a short summary by default; `--verbose` or `--json` gives full JSON on supported commands.

## Account and workspace

| Command | Purpose |
| --- | --- |
| `version`, `update-check`, `update` | Check or update the CLI |
| `login`, `logout`, `whoami` | Manage your user session |
| `org create`, `org list`, `org select` | Create, list, or select a workspace |
| `health` | Check configured service health |

## Robots

| Command | Purpose |
| --- | --- |
| `robot create`, `robot list`, `robot show` | Manage robot records |
| `robot status`, `robot capabilities` | Inspect connectivity and App compatibility |
| `robot enrollment-token`, `daemon enroll` | Enroll a Daemon with a single-use token |
| `robot credentials`, `robot rotate`, `robot revoke` | Inspect or rotate device credentials |

## App authoring and catalog

| Command | Purpose |
| --- | --- |
| `scaffold`, `app init` | Create a starter App project |
| `app validate`, `app bundle fetch`, `app build` | Check and build declared targets |
| `app push`, `app publish` | Push images and publish an immutable release |
| `app search`, `app list`, `app show` | Discover public or workspace Apps |
| `app import`, `app imports` | Add a shared or public release to a workspace |

`app push` uses the Ringfour managed registry. `app publish` accepts locally built images with a configured external repository, or a prebuilt manifest. See the [build workflow](./build-and-publish.md).

## Installations and runs

| Command | Purpose |
| --- | --- |
| `app install`, `app installations` | Install a revision and list robot installations |
| `app operation` | Inspect or wait for an installation operation |
| `app configure`, `app update`, `app rollback`, `app uninstall` | Change an existing installation |
| `app start`, `app stop`, `app run`, `app logs` | Operate and inspect runs |
| `app settings show`, `app settings set` | Inspect or replace live settings |
| `app artifacts`, `app artifact`, `app logbook` | List or download output and inspect history |
| `app interaction`, `app respond`, `hitl list`, `hitl show`, `hitl respond` | Inspect and answer human interactions |

Examples for the normal [install and run workflow](./install-and-run.md):

```sh
ringfour-cli app configure <INSTALLATION_ID> --config values.json
ringfour-cli app update <INSTALLATION_ID> <REVISION_ID> --config values.json
ringfour-cli app rollback <INSTALLATION_ID> --revision <REVISION_ID> --configuration-revision <CONFIGURATION_REVISION_ID>
ringfour-cli app settings show <INSTALLATION_ID>
ringfour-cli app settings set <INSTALLATION_ID> --file settings.json
ringfour-cli app artifacts --app <APP_ID> --robot <ROBOT_ID>
ringfour-cli app artifact <RUN_ID> <ARTIFACT_ID> --output ./report.bin
```

The IDs are examples to replace with values returned by your commands. `app install` and `app update` use the release defaults when `--config` is omitted.
