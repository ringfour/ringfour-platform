---
title: Install and run an App
description: Find the release and robot, wait for installation, and check the run.
---

Start with a published release and an enrolled robot in your selected workspace. Run these commands from a terminal where you have [signed in](./sign-in.md).

## Choose a robot and release

Find your robot and App:

```sh
ringfour-cli robot list
ringfour-cli app list
```

These commands read workspace records. Copy the robot ID as `ROBOT_ID` and the App ID as `APP_ID`. Substitute those IDs in the commands below.

```sh
ringfour-cli app show <APP_ID>
```

Find the release you want and copy its revision ID as `REVISION_ID`.

```sh
ringfour-cli robot capabilities <ROBOT_ID> --revision <REVISION_ID>
```

Check the compatibility result. For example, an arm64 robot needs a published `linux/arm64` target. If the check reports an incompatible target, publish a compatible release or choose another robot.

## Install, then start

```sh
ringfour-cli app install <REVISION_ID> --robot <ROBOT_ID>
```

This queues installation of the exact release on the selected robot. Save the returned installation ID as `INSTALLATION_ID` and operation ID as `OPERATION_ID`.

```sh
ringfour-cli app operation <OPERATION_ID> --wait
```

Wait for `succeeded` before starting the App. A failed operation reports its failure and exits with status 1. The default wait is 600 seconds. Set `--timeout SECONDS` to change it. If the command times out, it exits with status 1. The operation can continue on the robot. Read the same operation ID again before retrying the install.

If you need to recover the installation ID, list the robot's installations:

```sh
ringfour-cli app installations --robot <ROBOT_ID>
```

```sh
ringfour-cli app start <INSTALLATION_ID>
```

This queues a run of the installed release and configuration. It returns a run ID and a new operation ID. Save the run ID as `RUN_ID` to inspect its state and output.

## Check the run and its output

```sh
ringfour-cli app run <RUN_ID>
ringfour-cli app logs <RUN_ID> --follow
```

`app run` reads the run state and snapshot. `app logs --follow` streams the stored stdout and stderr until output is complete. These commands leave the run state unchanged.

## Stop a run

```sh
ringfour-cli app stop <INSTALLATION_ID> --run <RUN_ID>
```

This requests a stop for that exact run and returns an operation ID. Check it with `app operation --wait` and check the final run state with `app run <RUN_ID>`.

You can request a stop while a start is accepted and the robot is offline. The request remains pending until the Daemon confirms the terminal state. If the Daemon is already processing the start, the App can run briefly before stopping.

To change startup configuration or install another release, see the [command reference](./commands.md).
