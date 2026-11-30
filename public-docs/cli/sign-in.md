---
title: Sign in
description: Use device authorization and select a Ringfour workspace.
---

# Sign in

The CLI uses Auth0 Device Authorization Flow. You sign in as yourself; the robot Daemon uses its own enrolled identity.

```sh
ringfour-cli login
ringfour-cli whoami
ringfour-cli org list
ringfour-cli org select <WORKSPACE_ID>
```

`login` prints a verification URL and code. Complete the browser step, then return to the terminal. Add `--no-browser` if you want to open the URL yourself.

The selected workspace is saved per user. Commands that support `--org` can target another workspace without changing that selection. Your role in the workspace controls which actions you can take.

```sh
ringfour-cli robot list
ringfour-cli logout
```

`logout` clears the stored login and selected workspace. The CLI stores tokens in the operating system credential store, not in [config.json](./configuration.md).
