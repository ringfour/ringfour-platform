---
title: Build and publish an App
description: Build a target image locally and publish an immutable App release.
---

# Build and publish an App

An App project has an editable `app.yaml`, a Dockerfile, and declared source files. Build targets in `app.yaml` select the Linux architecture, independently of your development machine's architecture.

![App source builds into target images, which are pushed to a registry before robot installation.](./assets/app-release-flow.svg)

## Create and check a project

Clone the starter project with Git, then edit its `app.yaml` and source files:

```sh
ringfour-cli scaffold my-ringfour-app
cd my-ringfour-app
ringfour-cli app validate .
ringfour-cli app bundle fetch .
```

`bundle fetch` verifies the Python wheel bundle pinned by the project. If you already have a project, start with `app validate` in its directory.

For robot-local working files, a v2 `app.yaml` can request storage:

```yaml
storage:
  persistent: true
  shared:
    - name: models
      access: read-only
```

`/data` is private to one installation on one robot. A requested shared volume
appears at `/shared/models` only after a robot operator creates the volume and
approves the installed release in Studio. The approval includes the declared
access mode. A changed release needs a new approval. Run
`ringfour-cli app validate .` after changing the declaration. Stored files stay on the robot
across runs and uninstall; artifacts published for a run use a separate path.

## Build locally

You need a working Docker Engine and Buildx. Each declared `linux/amd64` or `linux/arm64` target gets its own loaded image. The build remains local until you publish it.

```sh
ringfour-cli app build .
```

The CLI stages declared files and verified wheel inputs, then records local image IDs and the source fingerprint in `.ringfour/build.json`. Building an amd64 target on an Apple Silicon Mac is a cross-platform Buildx build; the robot does not build the image during installation.

## Publish to the Ringfour registry

Select your workspace, then push the App:

```sh
ringfour-cli org select <WORKSPACE_ID>
ringfour-cli app push .
```

`app push` builds if needed, requests the App's assigned registry repository, pushes each target image, checks the remote digest and platform, then publishes release metadata to the API. Publication defaults to `unlisted`: the App belongs to your workspace's Apps collection. Public Hub listing is reserved for the Ringfour publisher.

For an external registry, set `targets[].repository` in `app.yaml`, run `app build .`, then use `app publish .`. The registry must be reachable and configured for Docker push. A prepared digest-pinned manifest can also be published with `app publish --manifest FILE`.

Each App release is immutable. If source or display metadata changes after publication, increment `release` in `app.yaml` before publishing again. The release manifest stores concrete image digests for each platform, so the API can select the image matching a robot's engine. [Install and run](./install-and-run.md) is a separate step.
