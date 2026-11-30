# Ringfour — App LAN Endpoints

## Goal
Allow an installed App to expose declared HTTP services on the robot's LAN and display their actual published addresses in Studio. No remote tunneling in this iteration.

## Authoring
Extend `app.yaml` and the immutable release manifest with optional `endpoints` (default empty):

```yaml
endpoints:
  - name: dashboard
    port: 7860
    protocol: http
```

Validate unique names and TCP container ports (1–65535); HTTP including WebSocket upgrades only. CLI carries declarations into the frozen manifest. Update canonical contracts and generated/copied validators; existing releases remain valid. The App binds its server to `0.0.0.0` inside its container.

## Installation and execution
- LAN publishing is disabled by default; an authorized robot owner/operator explicitly enables declared endpoints for an installation. App authors cannot override this policy.
- Daemon retains its isolated Docker network and existing security settings. Publish only approved declared ports via Docker `ExposedPorts` and `HostConfig.PortBindings`; no host networking or arbitrary Docker options.
- Bind only to an explicitly configured robot LAN address/interface, not all interfaces. Fail closed if unavailable; do not automatically open router ports. Owner network/firewall policy must restrict access to trusted LAN clients (including Docker forwarding rules).
- Let Docker allocate host ports, then inspect actual bindings. Do not assume host port equals container port. Record bindings in run intent/observations as appropriate; validate ownership and permitted bindings on reconciliation. Report conflicts/failures without weakening isolation.
- Endpoints exist only while the associated run is active. On stop/failure/recovery, reconcile and remove stale exposure; do not report stopped or stale runs as reachable. Handle address changes by invalidating stale observations and safely recreating bindings when needed.

## Backend and Studio
Extend existing run observations and authorized installation/run read models with endpoint name, container port, actual host IP/port, protocol, publication state and observation timestamp. Validate reports against the active run and immutable manifest; preserve tenant scoping and backward compatibility. Reuse existing observation transport; no separate endpoint service.

Add an **Endpoints** section to App Overview for the selected installation. Show declared endpoints, LAN enable/disable control for authorized users, actual published port and address, copy URL and Open action. Example: `http://192.168.1.42:32781`. Distinguish disabled, not running, published, failed and stale/unknown. Published means Docker binding observed, not verified HTTP health or browser reachability. Open in a separate tab, not an iframe.

Warn explicitly: LAN endpoints do not inherit Ringfour authentication or TLS; anyone with network access may reach them. Apps requiring authentication must implement it. Studio permissions control publishing and metadata visibility, not direct LAN requests. Remote access is out of scope.

## Acceptance
- Existing Apps without endpoints behave unchanged.
- Camera Bot HTTP UI opens from another trusted LAN device; WebSocket traffic works.
- Undeclared or disabled ports are not published by Daemon; no wildcard bind or host-network fallback.
- Actual allocated ports are displayed; conflicts, restart/reconciliation, offline observations and stop/failure cleanup are tested.
- Cross-workspace users cannot read or modify endpoint configuration through Platform APIs.
- Existing motion admission, Agent ownership and run lifecycle remain unchanged.

## Deferred
Authenticated remote tunnels, provider APIs, public DNS, TLS, arbitrary TCP/UDP and multi-container Apps/Compose. Keep endpoint declarations transport-neutral enough for future remote access without implementing it now.

## Review basis
Static review of ringfour-platform commit `7935fd42637509e724be027db6317abcf63e3214`: App engine, v2 authoring/manifest schemas, CLI manifest code, device observation schema, App Overview and authoring documentation. No live deployment or tests executed. LAN address selection and authorization role details are proposed design choices to validate against deployment policy.
