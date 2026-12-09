import { useEffect, useState } from "react";
import {
  type AppEndpoint,
  type AppRun,
  readJson,
  type Token,
} from "@/lib/apps";

export function useEndpointRun(
  runs: AppRun[],
  installationId: string | undefined,
  hasEndpoints: boolean,
  token: Token,
) {
  const [observedRun, setObservedRun] = useState<AppRun | null>(null);
  const [, setNow] = useState(() => Date.now());
  const installationRuns = runs.filter(
    (run) => run.installation_id === installationId,
  );
  const latestFromProps = installationRuns.sort((a, b) =>
    b.requested_at.localeCompare(a.requested_at),
  )[0];
  const latest =
    observedRun && observedRun.id === latestFromProps?.id
      ? observedRun
      : latestFromProps;
  useEffect(() => {
    if (!hasEndpoints || !latestFromProps?.id) return;
    const runId = latestFromProps.id;
    const timer = window.setInterval(() => {
      setNow(Date.now());
      void readJson<AppRun>(token, `/v1/app-runs/${runId}`)
        .then(setObservedRun)
        .catch(() => setObservedRun(null));
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [latestFromProps?.id, hasEndpoints, token]);
  return { latest, now: Date.now() };
}

export function AppLanEndpoints({
  declarations,
  latest,
  now,
}: {
  declarations: AppEndpoint[];
  latest?: AppRun;
  now: number;
}) {
  return (
    <section
      aria-labelledby="app-lan-endpoints"
      className="mt-4 grid gap-2 border-t border-border pt-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="app-lan-endpoints" className="font-display text-sm font-medium">
          LAN endpoints
        </h2>
      </div>
      <p className="text-xs text-muted-foreground">
        Anyone with network access can reach published endpoints. Apps provide
        their own authentication and TLS.
      </p>
      <ul className="divide-y divide-border">
        {declarations.map((endpoint) => {
          const observed =
            latest?.state === "running"
              ? latest.endpoints?.find((item) => item.name === endpoint.name)
              : undefined;
          const stale = latest?.received_at
            ? now - Date.parse(latest.received_at) > 90_000
            : true;
          const published =
            !!observed &&
            observed.state === "published" &&
            !stale &&
            latest?.state === "running";
          const wildcardPort =
            published && observed?.host_ip === "0.0.0.0"
              ? observed.host_port
              : null;
          const address =
            published &&
            !wildcardPort &&
            observed?.host_ip &&
            observed.host_port
              ? `http://${observed.host_ip.includes(":") ? `[${observed.host_ip}]` : observed.host_ip}:${observed.host_port}`
              : "";
          let state = "Not running";
          if (latest?.state === "failed") state = "Failed";
          if (latest?.state === "accepted") state = "Starting";
          if (latest?.state === "running") {
            state = stale
              ? "Stale / unknown"
              : published
                ? "Published"
                : "Unknown";
          }
          return (
            <li
              className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2"
              key={endpoint.name}
            >
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <strong>{endpoint.name}</strong>
                <span
                  className={
                    published ? "text-success" : "text-muted-foreground"
                  }
                >
                  {state}
                </span>
              </div>
              <p className="break-all text-xs text-muted-foreground">
                HTTP · port {endpoint.port}
                {address ? ` · ${address}` : ""}
                {wildcardPort
                  ? ` · Use your robot’s IP with port ${wildcardPort}`
                  : ""}
              </p>
              {address && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={() => void navigator.clipboard.writeText(address)}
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
            </li>
          );
        })}
      </ul>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer">About LAN publishing</summary>
        <p className="mt-1">
          Published means Docker reported a binding. HTTP health and browser
          reachability depend on the App and network. Limit access to trusted
          LAN clients with network and firewall rules.
        </p>
      </details>
    </section>
  );
}
