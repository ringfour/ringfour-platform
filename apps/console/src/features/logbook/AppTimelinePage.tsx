import { useEffect, useState } from "react";
import { PageHeading } from "@/components/PageHeading";
import { RunTimeline } from "@/features/logbook/RunTimeline";
import {
  loadOverview,
  type OverviewData,
} from "@/features/overview/overview-data";
import { useApiToken } from "@/hooks/useApiToken";
import { timelineListPath, useLocation } from "@/lib/location";
import "@/styles/app-workflows.css";
import "@/features/logbook/logbook.css";

export function AppTimelinePage({
  organizationId,
}: {
  organizationId: string;
}) {
  const token = useApiToken();
  const location = useLocation();
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setData(null);
    loadOverview(organizationId, token, {
      attribution: true,
      fullHistory: true,
    })
      .then((value) => {
        if (live) {
          setData(value);
          setError("");
        }
      })
      .catch((cause) => {
        if (live)
          setError(
            cause instanceof Error
              ? cause.message
              : "App timeline is unavailable.",
          );
      });
    return () => {
      live = false;
    };
  }, [organizationId, token]);
  const robotFilter = location.searchParams.get("robot") ?? "";
  const appFilter = location.searchParams.get("app_id") ?? "";
  const stateFilter = location.searchParams.get("state") ?? "";
  const robots =
    data?.robots.filter((robot) => !robotFilter || robot.id === robotFilter) ??
    [];
  const runs =
    data?.runs.filter(
      (run) =>
        (!robotFilter || run.robot.id === robotFilter) &&
        (!appFilter || run.appId === appFilter) &&
        (!stateFilter || run.state === stateFilter),
    ) ?? [];
  return (
    <main className="logbook2-page">
      <PageHeading
        title="Timeline"
        description={
          data ? <span id="console-timeline-summary" /> : "Loading timeline…"
        }
        actions={
          <nav className="app-actions" aria-label="Logbook views">
            <a
              className="button-secondary"
              href={timelineListPath(organizationId, location.searchParams)}
            >
              List
            </a>
            <a
              className="button-secondary"
              aria-current="page"
              href={location.pathname + location.search}
            >
              Timeline
            </a>
          </nav>
        }
      >
        <div id="console-timeline-toolbar" />
      </PageHeading>
      {error && (
        <p role="alert" className="app-feedback app-feedback-error">
          {error}
        </p>
      )}
      {data ? (
        <RunTimeline
          robots={robots}
          robotFilter={robotFilter || undefined}
          runs={runs}
          memberNames={data.memberNames}
          workspace={organizationId}
          token={token}
        />
      ) : (
        <section className="app-panel">
          <p>{error || "Loading App timeline…"}</p>
        </section>
      )}
    </main>
  );
}
