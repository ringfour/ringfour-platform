import type {
  App,
  AppRun,
  Installation,
  Revision,
  Robot,
  Token,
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
  latest,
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
  latest?: AppRun;
  token: Token;
}) {
  const currentRun =
    latest?.state === "running" || latest?.state === "accepted"
      ? latest
      : undefined;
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
      {installation?.candidate?.failure && (
        <p role="alert" className="text-sm text-destructive">
          {installation.candidate.failure.message}
        </p>
      )}
    </div>
  );
}
