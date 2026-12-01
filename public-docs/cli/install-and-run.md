---
title: Install and run an App
description: Check robot compatibility, install a release, and start a run.
---

# Install and run an App

Publishing makes a release available; it does not install or start it on a robot. The API matches a published target to the robot's engine architecture and checks its requirements. The robot Daemon then pulls that exact image from the registry.

## Choose a robot and release

```sh
ringfour-cli robot list
ringfour-cli app list
ringfour-cli app show <APP_ID>
ringfour-cli robot capabilities <ROBOT_ID> --revision <REVISION_ID>
```

Check the `compatibility` result before installing. An App with only `linux/amd64` images cannot install on an arm64 robot until an arm64 target is published in a new release.

## Install, then start

```sh
ringfour-cli app install <REVISION_ID> --robot <ROBOT_ID>
ringfour-cli app operation <OPERATION_ID> --wait
ringfour-cli app installations --robot <ROBOT_ID>
ringfour-cli app start <INSTALLATION_ID>
```

The install command returns an operation ID. Wait for the Daemon's result and use the installation ID from the result or installation list. `app start` creates a run and returns a run ID and operation ID. Only a run creates and starts the App container.

```sh
ringfour-cli app run <RUN_ID>
ringfour-cli app logs <RUN_ID> --follow
ringfour-cli app stop <INSTALLATION_ID> --run <RUN_ID>
```

Stop names the exact run so an old request cannot stop a later one. To change a release's startup configuration, use `app configure` or `app update` with a complete JSON object. See [commands](./commands.md) for those forms and [build and publish](./build-and-publish.md) for the path to a new release.

If a start remains accepted but the robot is offline, use `app stop` with that installation and run ID to request cancellation. The request remains pending until the Daemon can confirm the run's terminal state. If the start is already being processed, the App may run briefly before it stops. An operator may need to update the Daemon if it cannot process the start command.
