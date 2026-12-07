import { useCallback } from "react";
import { AppOperationStatus } from "@/components/AppOperationStatus";
import { PageHeading } from "@/components/PageHeading";
import { AppFiles } from "@/features/files/AppFiles";
import { compatibilityMessage } from "@/lib/app-compatibility";
import {
  type Compatibility,
  type Installation,
  readJson,
  startInstalledApp,
} from "@/lib/apps";
import { appPath, useLocation, visit } from "@/lib/location";
import { AppActivity } from "./AppActivity";
import { AppExecution } from "./AppExecution";
import { AppLanEndpoints, useEndpointRun } from "./AppLanEndpoints";
import { AppLiveSettings } from "./AppLiveSettings";
import { AppOverview } from "./AppOverview";
import { AppReleaseManagement } from "./AppReleaseManagement";
import { AppStartupConfiguration } from "./AppStartupConfiguration";
import type { AppsScope } from "./model";
import { useAppStore } from "./useAppStore";
import { useAppsController } from "./useAppsController";
import { AppDetailFrame } from "./views/AppDetailFrame";
import { InstalledAppsView } from "./views/InstalledAppsView";
import { StoreInstallDialog } from "./views/StoreInstallDialog";
import "@/styles/app-workflows.css";
export function AppsPage(props: AppsScope) {
  const { organizationId, focusAppId } = props;
  const installRequested = useLocation().searchParams.get("install") === "1";
  const {
    token,
    operation,
    error,
    loading,
    changing,
    snapshot: {
      apps,
      robots,
      installations,
      runs,
      revisionChoices,
      configurationValues,
    },
    selection: {
      robotFilter,
      query,
      focusedApp,
      focusedRevision,
      focusedInstallations,
      selectedInstallationId,
      selectedInstallation,
      focusedRobot,
      detail,
      focusedSection,
    },
    permissions: { canManage, canOperate },
    actions: {
      refresh: refreshAfterOperation,
      run: update,
      pendingCancellation,
      setChanging,
      markLiveDirty: setLiveDirty,
    },
    startup,
  } = useAppsController(props);
  const installedRevision = revisionChoices[focusAppId ?? ""]?.find(
    (item) => item.id === selectedInstallation?.installed?.revision_id,
  );
  const endpoints =
    selectedInstallation?.endpoints ??
    installedRevision?.manifest.endpoints ??
    [];
  const { latest, now } = useEndpointRun(
    runs,
    selectedInstallation?.id,
    focusedSection === "overview" && endpoints.length > 0,
    token,
  );
  const {
    editing,
    dirty: startupDirty,
    error: startupError,
    activeFor,
    edit: editConfiguration,
  } = startup;
  const runFromList = async (installation: Installation) => {
    if (!canOperate || installation.organization_id !== organizationId)
      throw new Error("Operator access is required to run this App.");
    if (!installation.installed)
      throw new Error("Install a release before running this App.");
    if (installation.candidate && installation.candidate.state !== "failed")
      throw new Error("Wait for the installation change to finish.");
    if (
      runs.some(
        (run) =>
          run.robot_id === installation.robot_id &&
          (run.state === "accepted" || run.state === "running"),
      )
    )
      throw new Error("This robot is already starting or running an App.");
    const [status, compatibility] = await Promise.all([
      readJson<{ connectivity: "online" | "offline" }>(
        token,
        `/v1/robots/${installation.robot_id}/app-status`,
      ),
      readJson<Compatibility>(
        token,
        `/v1/robots/${installation.robot_id}/app-compatibility?revision_id=${installation.installed.revision_id}`,
      ),
    ]);
    if (status.connectivity !== "online")
      throw new Error(
        "The robot is offline. Start the App when it reconnects.",
      );
    if (compatibility.status !== "compatible")
      throw new Error(compatibilityMessage(compatibility.status));
    const result = await startInstalledApp(token, installation);
    visit(
      `${appPath(installation.app_id, organizationId, installation.id)}&operation=${encodeURIComponent(result.operation_id)}`,
    );
  };
  if (focusAppId && loading)
    return (
      <main className="app-workflow-page">
        <PageHeading
          title="Opening App…"
          description={<span role="status">Loading App details</span>}
        />
      </main>
    );
  if (focusAppId && !focusedApp)
    return (
      <main className="app-workflow-page">
        <PageHeading
          title="App details could not be opened"
          description={
            error || "This App is unavailable in the selected workspace."
          }
          actions={
            <button
              className="button-secondary"
              type="button"
              onClick={refreshAfterOperation}
            >
              Try again
            </button>
          }
        />
      </main>
    );
  if (selectedInstallationId && !selectedInstallation)
    return (
      <main className="app-workflow-page">
        <PageHeading
          title="Installation unavailable"
          description="This installation is unavailable in the selected workspace."
          actions={
            <a
              className="button-secondary"
              href={appPath(focusAppId ?? "", organizationId)}
            >
              Choose a current robot installation →
            </a>
          }
        />
      </main>
    );
  if (!detail || !focusedApp)
    return (
      <>
        {operation && (
          <AppOperationStatus
            operationId={operation}
            token={token}
            onTerminal={refreshAfterOperation}
          />
        )}
        <InstalledAppsView
          workspace={organizationId}
          apps={apps}
          robots={robots}
          installations={installations}
          revisionChoices={revisionChoices}
          runs={runs}
          robotFilter={robotFilter}
          query={query}
          loading={loading}
          error={error}
          onRetry={refreshAfterOperation}
          canOperate={canOperate}
          onRun={runFromList}
        />
      </>
    );
  return (
    <AppDetailFrame
      app={focusedApp}
      workspace={organizationId}
      installations={focusedInstallations}
      robots={robots}
      selected={selectedInstallation}
      targetRobotId={robotFilter}
      section={focusedSection}
      revision={revisionChoices[focusAppId ?? ""]?.find(
        (item) =>
          item.id ===
          (selectedInstallation
            ? (selectedInstallation.installed?.revision_id ??
              selectedInstallation.candidate?.revision_id)
            : focusedRevision?.id),
      )}
      execution={
        (selectedInstallation || robotFilter) && (
          <AppExecution
            key={`${selectedInstallation?.id ?? "choose-target"}:${selectedInstallation?.installed?.revision_id ?? ""}`}
            app={focusedApp}
            organizationId={organizationId}
            installation={selectedInstallation}
            installationCount={focusedInstallations.length}
            robot={focusedRobot}
            runs={runs}
            apps={apps}
            token={token}
            canOperate={canOperate}
            canInstall={canManage}
            releaseId={focusedRevision?.id}
            pendingOperation={
              changing ||
              !!(
                selectedInstallation?.candidate &&
                selectedInstallation.candidate.state !== "failed"
              )
            }
            pendingCancellation={pendingCancellation}
            onAction={(kind) => {
              if (selectedInstallation) void update(selectedInstallation, kind);
            }}
          />
        )
      }
      operation={operation}
      endpoints={
        focusedSection === "overview" &&
        selectedInstallation &&
        endpoints.length > 0 && (
          <AppLanEndpoints
            key={selectedInstallation.id}
            installation={selectedInstallation}
            declarations={endpoints}
            latest={latest}
            now={now}
            canOperate={canOperate}
            onChanged={refreshAfterOperation}
            token={token}
          />
        )
      }
    >
      {error && (
        <p role="alert" className="app-feedback app-feedback-error">
          {error}
        </p>
      )}
      {operation &&
        !installRequested &&
        focusedSection !== "settings" &&
        !(detail && focusedSection === "overview" && selectedInstallation) && (
          <AppOperationStatus
            operationId={operation}
            token={token}
            onTerminal={refreshAfterOperation}
          />
        )}
      {installRequested && canManage && (
        <DrawerInstall
          organizationId={organizationId}
          workspaceRole={props.workspaceRole}
          onChanged={refreshAfterOperation}
        />
      )}
      {focusedSection === "overview" && (
        <AppOverview
          app={focusedApp}
          organizationId={organizationId}
          installation={selectedInstallation}
          installations={focusedInstallations}
          robots={robots}
          revisions={revisionChoices[focusAppId ?? ""] ?? []}
          runs={runs}
          revision={installedRevision}
          canOperate={canOperate}
          canInstall={canManage && !robotFilter}
          latest={latest}
          token={token}
        />
      )}
      {detail &&
        focusedSection === "overview" &&
        focusedApp &&
        selectedInstallation && (
          <AppReleaseManagement
            key={selectedInstallation.id}
            app={focusedApp}
            installation={selectedInstallation}
            robot={focusedRobot}
            revisions={revisionChoices[focusAppId ?? ""] ?? []}
            runs={runs}
            token={token}
            canManage={canManage}
            onChanged={refreshAfterOperation}
            onPendingChange={setChanging}
          />
        )}
      {focusedSection === "settings" && (
        <AppStartupConfiguration
          installation={selectedInstallation}
          revision={revisionChoices[focusAppId ?? ""]?.find(
            (item) => item.id === selectedInstallation?.installed?.revision_id,
          )}
          values={configurationValues[selectedInstallation?.id ?? ""] ?? {}}
          editing={
            editing?.installation.id === selectedInstallation?.id
              ? editing
              : null
          }
          dirty={startupDirty}
          active={!!selectedInstallation && activeFor(selectedInstallation)}
          canManage={canManage}
          error={startupError}
          onEdit={() => {
            if (selectedInstallation)
              void editConfiguration(selectedInstallation);
          }}
          onChange={startup.change}
          onSave={(event) => void startup.save(event)}
          onCancel={startup.cancel}
          feedback={
            operation ? (
              <AppOperationStatus
                operationId={operation}
                token={token}
                installationId={selectedInstallation?.id}
                organizationId={organizationId}
                onTerminal={refreshAfterOperation}
              />
            ) : undefined
          }
        />
      )}
      {detail && focusedSection === "settings" && selectedInstallation && (
        <AppLiveSettings
          key={selectedInstallation.id}
          installationId={selectedInstallation.id}
          organizationId={organizationId}
          robotName={focusedRobot?.name ?? "Robot"}
          token={token}
          canManage={canManage}
          onDirtyChange={setLiveDirty}
        />
      )}
      {detail && focusedSection === "files" && (
        <AppFiles
          key={`${focusAppId ?? ""}:${selectedInstallation?.id ?? "all"}`}
          appId={focusAppId ?? ""}
          organizationId={organizationId}
          installationId={selectedInstallation?.id}
          robotName={focusedRobot?.name}
          robots={robots}
          runs={runs.filter((run) => run.snapshot.app_id === focusAppId)}
          token={token}
        />
      )}
      {detail && focusedSection === "activity" && (
        <AppActivity
          key={`${focusAppId ?? ""}:${selectedInstallation?.id ?? "all"}`}
          appId={focusAppId ?? ""}
          organizationId={organizationId}
          robots={robots}
          runs={runs.filter((run) => run.snapshot.app_id === focusAppId)}
          installationId={selectedInstallation?.id}
          token={token}
        />
      )}
    </AppDetailFrame>
  );
}

function DrawerInstall({
  organizationId,
  workspaceRole,
  onChanged,
}: {
  organizationId: string;
  workspaceRole?: string;
  onChanged: () => void;
}) {
  const model = useAppStore({ organizationId, workspaceRole, drawer: true });
  const refresh = model.refreshAfterOperation;
  const onTerminal = useCallback(() => {
    refresh();
    onChanged();
  }, [refresh, onChanged]);
  if (!model.selectedApp || !model.selectedRevision) {
    return model.error ? (
      <p role="alert">{model.error}</p>
    ) : (
      <p role="status">Loading releases…</p>
    );
  }
  return (
    <StoreInstallDialog
      model={{
        ...model,
        refreshAfterOperation: onTerminal,
      }}
      app={model.selectedApp}
      revision={model.selectedRevision}
    />
  );
}
