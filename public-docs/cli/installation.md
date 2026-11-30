---
title: Installation
description: Install and update Ringfour CLI on macOS or Linux.
---

# Installation

The main-channel release provides a Python wheel for macOS and Linux. The installer supports Intel and Apple Silicon Macs, and x86_64 and aarch64 Linux hosts. It installs the wheel with `uv` in an isolated tool environment; Python 3.13 is used for that environment.

## Install

Run the installer in a shell:

```sh
curl -fsSL https://raw.githubusercontent.com/ringfour/ringfour-platform/main/cli-installer.sh | sh
ringfour-cli version
```

The installer selects the latest complete `main-<run-id>-<attempt>` Platform release, checks the wheel against its `SHA256SUMS`, and installs it. If the command is not on your `PATH` yet, open a new shell as the installer instructs.

## Update

```sh
ringfour-cli update-check
ringfour-cli update
ringfour-cli version
```

`update-check` compares your installed version with the latest verified release. `update` downloads and verifies the new wheel before reinstalling the tool. Your [configuration](./configuration.md) and sign-in state remain in their per-user locations.

Next: [sign in](./sign-in.md).
