import { ArrowRight, Play } from "lucide-react";
import { useState } from "react";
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
  canOperate = false,
  onRun,
}: {
  appId: string;
  workspace: string;
  installations: Installation[];
  robots: Robot[];
  revisions: Revision[];
  runs: AppRun[];
  canOperate?: boolean;
  onRun?: (installation: Installation) => Promise<void>;
}) {
  const [pendingId, setPendingId] = useState("");
  const [runError, setRunError] = useState<{
    installationId: string;
    message: string;
  } | null>(null);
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
        const robotBusy = runs.some(
          (run) =>
            run.robot_id === installation.robot_id &&
            ["accepted", "running"].includes(run.state),
        );
        const runDisabledReason = !canOperate
          ? "Operator access is required."
          : installation.candidate && installation.candidate.state !== "failed"
            ? "Wait for the installation change to finish."
            : robotBusy
              ? "This robot is already starting or running an App."
              : pendingId
                ? "A start request is in progress."
                : "";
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
            <div className="app-installation-row">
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
              {onRun && installation.installed && (
                <button
                  className="app-installation-run button-primary"
                  type="button"
                  aria-label={`Run ${robotName(installation.robot_id)}`}
                  title={runDisabledReason || undefined}
                  disabled={Boolean(runDisabledReason)}
                  onClick={async () => {
                    setPendingId(installation.id);
                    setRunError(null);
                    try {
                      await onRun(installation);
                    } catch (cause) {
                      setRunError({
                        installationId: installation.id,
                        message:
                          cause instanceof Error
                            ? cause.message
                            : "Could not start this App.",
                      });
                    } finally {
                      setPendingId("");
                    }
                  }}
                >
                  <Play size={15} aria-hidden="true" />
                  {pendingId === installation.id ? "Starting…" : "Run"}
                </button>
              )}
            </div>
            {runError?.installationId === installation.id && (
              <p className="app-installation-run-error" role="alert">
                {runError.message}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
