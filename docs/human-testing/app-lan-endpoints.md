# App LAN endpoint external checks

Status: not run in this checkout. The operator controls Platform and virtual stack
reloads/rebuilds, and this change has not been deployed to a robot LAN.

On a robot with a trusted LAN address and firewall policy configured:

1. Install a v2 Camera Bot release declaring its HTTP UI port. Confirm its
   installation is disabled by default and that Docker publishes no App port.
2. Set `RINGFOUR_APP_LAN_ADDRESS` to the robot's LAN IP, reload the Daemon as
   an operator action, enable publishing in Studio, and start the App.
3. From another trusted LAN device, open Studio's observed URL and verify the
   HTTP UI and WebSocket upgrades. Confirm the host port shown is Docker's
   allocated port and that no undeclared port or wildcard bind is present.
4. Stop the App and verify the URL is no longer reachable. Repeat after an App
   failure, Daemon restart, API outage/reconnect, and robot LAN address change.
5. Verify the robot firewall, including Docker forwarding rules, blocks clients
   outside the trusted LAN. No router port should be opened.

Automated tests cover manifest validation, authorized installation policy,
Docker binding construction and inspection, run observations, stale UI links,
workspace isolation, stop cleanup, and restart reconciliation. They do not prove
HTTP/WebSocket reachability or firewall behavior on a physical robot.
