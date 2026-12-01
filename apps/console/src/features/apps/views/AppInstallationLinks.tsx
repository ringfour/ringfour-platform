import { ArrowRight } from "lucide-react";
import type { AppRun, Installation, Revision, Robot } from "@/lib/apps";
import { appPath } from "@/lib/location";
import { RunStatus } from "@/views/RunStatus";

export function AppInstallationLinks({
  appId,
  workspace,
  installations,
  robots,
  revisions,
  runs,
}: {
  appId: string;
  workspace: string;
  installations: Installation[];
  robots: Robot[];
  revisions: Revision[];
  runs: AppRun[];
}) {
  const robotName = (id: string) =>
    robots.find((robot) => robot.id === id)?.name ?? "Robot";
  const sorted = [...installations].sort((a, b) =>
    robotName(a.robot_id).localeCompare(robotName(b.robot_id)),
  );
  return (
    <ul className="app-installation-list">
      {sorted.map((installation) => {
        const revision = revisions.find(
          (item) =>
            item.id ===
            (installation.installed?.revision_id ??
              installation.candidate?.revision_id),
        );
        const active = runs.find(
          (run) =>
            run.installation_id === installation.id &&
            ["accepted", "running"].includes(run.state),
        );
        const state = installation.candidate
          ? installation.candidate.state === "failed"
            ? "Change failed"
            : installation.installed
              ? "Updating"
              : "Installing"
          : installation.installed
            ? "Idle"
            : "Not installed";
        return (
          <li key={installation.id}>
            <a
              className="app-installation-link"
              href={appPath(appId, workspace, installation.id)}
            >
              <span className="app-installation-link-copy">
                <strong>{robotName(installation.robot_id)}</strong>
                <small>
                  {installation.installed
                    ? `Release ${revision?.manifest.release ?? "unavailable"}`
                    : installation.candidate
                      ? `Pending release ${revision?.manifest.release ?? "unavailable"}`
                      : "No release installed"}
                </small>
              </span>
              {active ? (
                <RunStatus state={active.state} />
              ) : (
                <span>{state}</span>
              )}
              <ArrowRight size={16} aria-hidden="true" />
            </a>
          </li>
        );
      })}
    </ul>
  );
}
