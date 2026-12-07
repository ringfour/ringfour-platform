import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import {
  type App,
  type AppRun,
  type Installation,
  type Revision,
  type Robot,
  readJson,
  type Token,
} from "@/lib/apps";
import { appPath } from "@/lib/location";
import { StudioSection } from "@/views/StudioPage";
import { InstallationStorage } from "./AppStorage";
import { AppInstallationLinks } from "./views/AppInstallationLinks";
import { LatestCapture } from "./views/LatestCapture";
import { isCameraSnapshotLoop } from "./views/StoreHeaderImage";

export function AppOverview({
  app,
  organizationId,
  installation,
  installations = [],
  robots = [],
  revisions = [],
  runs,
  revision,
  canOperate,
  canInstall = false,
  onChanged,
  token,
}: {
  app: App;
  organizationId: string;
  installation?: Installation;
  installations?: Installation[];
  robots?: Robot[];
  revisions?: Revision[];
  runs: AppRun[];
  revision?: Revision;
  canOperate: boolean;
  canInstall?: boolean;
  onChanged: () => void;
  token: Token;
}) {
  const [saving, setSaving] = useState(false);
  const [endpointError, setEndpointError] = useState("");
  const [observedRun, setObservedRun] = useState<AppRun | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const declarations =
    installation?.endpoints ?? revision?.manifest.endpoints ?? [];
  const setLan = async (enabled: boolean) => {
    if (!installation) return;
    setSaving(true);
    setEndpointError("");
    try {
      await apiFetch(
        token,
        `/v1/app-installations/${installation.id}/lan-endpoints`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled }),
        },
      );
      onChanged();
    } catch (error) {
      setEndpointError(
        error instanceof Error
          ? error.message
          : "Could not update LAN publishing.",
      );
    } finally {
      setSaving(false);
    }
  };
  const installationRuns = runs.filter(
    (run) => run.installation_id === installation?.id,
  );
  const latestFromProps = installationRuns.sort((a, b) =>
    b.requested_at.localeCompare(a.requested_at),
  )[0];
  const latest =
    observedRun?.id === latestFromProps?.id ? observedRun : latestFromProps;
  const currentRun =
    latest?.state === "running" || latest?.state === "accepted"
      ? latest
      : undefined;
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
      if (latestFromProps?.id && declarations.length > 0)
        void readJson<AppRun>(token, `/v1/app-runs/${latestFromProps.id}`)
          .then(setObservedRun)
          .catch(() => setObservedRun(null));
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [latestFromProps?.id, declarations.length, token]);
  return (
    <div className="studio-sections">
      {!installation && (
        <StudioSection
          title="Robot installations"
          titleId="app-robot-installations"
          description="Each robot keeps its own release, startup configuration and live settings."
          actions={
            canInstall ? (
              <a
                className="button-secondary"
                href={`${appPath(app.id, organizationId)}&install=1`}
              >
                Install on a robot
              </a>
            ) : undefined
          }
        >
          {installations.some((item) => !item.removed_at) ? (
            <AppInstallationLinks
              appId={app.id}
              workspace={organizationId}
              installations={installations.filter((item) => !item.removed_at)}
              robots={robots}
              revisions={revisions}
              runs={runs}
            />
          ) : (
            <p>Select a robot above to install this App.</p>
          )}
        </StudioSection>
      )}
      {installation && (
        <InstallationStorage
          installation={installation}
          revision={revision}
          token={token}
          canOperate={canOperate}
          active={!!currentRun}
        />
      )}
      {installation && (
        <StudioSection
          title={
            isCameraSnapshotLoop(app) ? "Latest capture" : "Published output"
          }
          titleId="app-published-output"
          description={
            isCameraSnapshotLoop(app)
              ? undefined
              : "Files published by this installation."
          }
          actions={
            <a
              className="text-sm font-medium text-signal-text"
              href={appPath(app.id, organizationId, installation.id, "files")}
            >
              Open Files →
            </a>
          }
        >
          {isCameraSnapshotLoop(app) && (
            <LatestCapture
              key={installation.id}
              appId={app.id}
              organizationId={organizationId}
              installationId={installation.id}
              token={token}
              running={!!currentRun}
              runId={latest?.id}
            />
          )}
        </StudioSection>
      )}
      {installation && declarations.length > 0 && (
        <StudioSection
          title="Endpoints"
          titleId="app-lan-endpoints"
          description="Addresses published on the robot’s LAN while this App runs."
        >
          <p className="text-sm">
            LAN endpoints have no Ringfour authentication or TLS. Anyone with
            network access can reach them. Apps that need authentication must
            provide it. Studio permissions do not protect direct LAN requests.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={!!installation.lan_enabled}
              disabled={!canOperate || saving || !!currentRun}
              onChange={(event) => void setLan(event.target.checked)}
            />
            Publish declared endpoints on the robot LAN
          </label>
          {currentRun && (
            <p className="text-sm">Stop the App to change LAN publishing.</p>
          )}
          {endpointError && (
            <p role="alert" className="text-sm text-destructive">
              {endpointError}
            </p>
          )}
          <div className="grid gap-3">
            {declarations.map((endpoint) => {
              const observed =
                latest?.state === "running"
                  ? latest.endpoints?.find(
                      (item) => item.name === endpoint.name,
                    )
                  : undefined;
              const stale = latest?.received_at
                ? now - Date.parse(latest.received_at) > 90_000
                : true;
              const published =
                !!installation.lan_enabled &&
                !!observed &&
                observed.state === "published" &&
                !stale &&
                latest?.state === "running";
              const address =
                published && observed?.host_ip && observed.host_port
                  ? `http://${observed.host_ip.includes(":") ? `[${observed.host_ip}]` : observed.host_ip}:${observed.host_port}`
                  : "";
              const state = !installation.lan_enabled
                ? "Disabled"
                : !currentRun
                  ? latest?.state === "failed"
                    ? "Failed"
                    : "Not running"
                  : stale
                    ? "Stale / unknown"
                    : published
                      ? "Published"
                      : observed?.state === "failed"
                        ? "Failed"
                        : "Unknown";
              return (
                <div className="border border-border p-3" key={endpoint.name}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>{endpoint.name}</strong>
                    <span>{state}</span>
                  </div>
                  <p className="text-sm">
                    HTTP · container port {endpoint.port}
                    {address ? ` · ${address}` : ""}
                  </p>
                  {address && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className="button-secondary"
                        onClick={() =>
                          void navigator.clipboard.writeText(address)
                        }
                      >
                        Copy URL
                      </button>
                      <a
                        className="button-secondary"
                        href={address}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open
                      </a>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <p className="text-sm">
            Published means Docker reported a binding. It does not confirm HTTP
            health or browser reachability. Network and firewall rules must
            limit access to trusted LAN clients.
          </p>
        </StudioSection>
      )}
      {installation?.candidate?.failure && (
        <p role="alert" className="text-sm text-destructive">
          {installation.candidate.failure.message}
        </p>
      )}
    </div>
  );
}
