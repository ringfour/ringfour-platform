---
title: Configuration
description: Set the API endpoint and Auth0 client used by Ringfour CLI.
---

# Configuration

Release wheels include the public Ringfour API and Auth0 client settings. Set overrides only when connecting to another Platform deployment. Environment variables take precedence over the per-user JSON file, which takes precedence over release defaults.

## Per-user file

The default path is `~/.config/ringfour/config.json`, or `$XDG_CONFIG_HOME/ringfour/config.json`. Set `RINGFOUR_CONFIG` to use another path.

```json
{
  "api_url": "https://api.ringfour.eu",
  "auth0_domain": "YOUR_AUTH0_DOMAIN",
  "auth0_client_id": "YOUR_CLI_CLIENT_ID",
  "auth0_audience": "https://api.ringfour.eu"
}
```

The CLI also writes `selected_org` to this file when you select a workspace. Keep access tokens out of it.

## Environment overrides

| Variable | JSON key | Use |
| --- | --- | --- |
| `RINGFOUR_API_URL` | `api_url` | Platform API base URL |
| `RINGFOUR_AUTH0_DOMAIN` | `auth0_domain` | Auth0 tenant domain |
| `RINGFOUR_AUTH0_CLIENT_ID` | `auth0_client_id` | Device Authorization Flow client |
| `RINGFOUR_AUTH0_AUDIENCE` | `auth0_audience` | API audience (`https://api.ringfour.eu`) |
| `RINGFOUR_CONFIG` | — | Config file path |
| `RINGFOUR_DAEMON_URL` | — | Local Daemon URL for Daemon commands and health checks |

For example, point a shell at a local API and then [sign in](./sign-in.md):

```sh
export RINGFOUR_API_URL=http://localhost:8080
ringfour-cli login
```

Use `ringfour-cli health` to check the configured API and local Daemon endpoints.
