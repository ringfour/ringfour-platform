import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import {
  type Installation,
  type Revision,
  readJson,
  type Token,
} from "@/lib/apps";
import { StudioSection } from "@/views/StudioPage";

type Volume = {
  id: string;
  installation_id: string | null;
  scope: "private" | "shared";
  name: string;
  state: "pending" | "available" | "deleting" | "deleted" | "error";
  error_code: string | null;
  usage_bytes: number | null;
  measured_at: string | null;
  measurement_stale: boolean;
};
type Grant = {
  id: string;
  volume_id: string;
  installation_id: string;
  revision_id: string;
  access: "read-only" | "read-write";
};
type StorageState = {
  connectivity?: "online" | "offline";
  volumes: Volume[];
  grants: Grant[];
  free_bytes: number | null;
  disk_observed_at: string | null;
  disk_measurement_stale: boolean;
};

function measurement(bytes: number | null, stale: boolean) {
  if (bytes === null) return "Unavailable";
  const value =
    bytes < 1024 ? `${bytes} B` : `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
  return stale ? `${value} · stale` : value;
}

function useStorage(robotId: string, token: Token, enabled = true) {
  const [state, setState] = useState<StorageState | null>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      const current = await readJson<StorageState>(
        token,
        `/v1/robots/${robotId}/app-storage`,
      );
      if (!Array.isArray(current.volumes) || !Array.isArray(current.grants))
        throw new Error("Robot storage response is unavailable.");
      setState(current);
      setError("");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Storage is unavailable.",
      );
    }
  }, [robotId, token]);
  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);
  return { state, error, refresh };
}

export function InstallationStorage({
  installation,
  revision,
  token,
  canOperate,
  active,
}: {
  installation: Installation;
  revision?: Revision;
  token: Token;
  canOperate: boolean;
  active: boolean;
}) {
  const declared =
    !!revision?.manifest.storage?.persistent ||
    !!revision?.manifest.storage?.shared?.length;
  const { state, error, refresh } = useStorage(
    installation.robot_id,
    token,
    declared,
  );
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const declaration = revision?.manifest.storage;
  if (!declaration?.persistent && !declaration?.shared?.length) return null;
  const privateVolume = state?.volumes.find(
    (volume) =>
      volume.scope === "private" &&
      volume.installation_id === installation.id &&
      volume.state !== "deleted",
  );
  const change = async (
    path: string,
    method: "POST" | "PUT" | "DELETE",
    body?: object,
  ) => {
    setBusy(true);
    setActionError("");
    try {
      await apiFetch(token, path, {
        method,
        ...(body
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}),
      });
      await refresh();
    } catch (reason) {
      setActionError(
        reason instanceof Error ? reason.message : "Storage update failed.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <StudioSection
      title="App storage"
      titleId="app-storage"
      description="Storage stays on this robot after a run ends or the App is uninstalled."
      actions={
        <button
          className="button-secondary"
          type="button"
          onClick={() => void refresh()}
        >
          Refresh
        </button>
      }
    >
      {error && <p role="alert">{error}</p>}
      {actionError && (
        <p role="alert" className="text-destructive">
          {actionError}
        </p>
      )}
      <p className="text-sm">
        {state?.connectivity === "offline" && "Robot offline · "}
        Robot free disk:{" "}
        {state
          ? measurement(state.free_bytes, state.disk_measurement_stale)
          : "Loading…"}
      </p>
      {declaration.persistent && (
        <div className="border border-border p-3">
          <strong>/data</strong> · Private to this installation · read-write
          <p className="text-sm">
            {privateVolume
              ? `${privateVolume.state} · ${measurement(privateVolume.usage_bytes, privateVolume.measurement_stale || state?.connectivity === "offline")}`
              : "Allocated on first run"}
          </p>
        </div>
      )}
      {declaration.shared?.map((requested) => {
        const volume = state?.volumes.find(
          (item) =>
            item.scope === "shared" &&
            item.name === requested.name &&
            item.state !== "deleted",
        );
        const grant = state?.grants.find(
          (item) =>
            item.volume_id === volume?.id &&
            item.installation_id === installation.id &&
            item.revision_id === revision?.id &&
            item.access === requested.access,
        );
        return (
          <div className="border border-border p-3" key={requested.name}>
            <strong>/shared/{requested.name}</strong> · {requested.access}
            <p className="text-sm">
              {volume
                ? `${volume.state} · ${measurement(volume.usage_bytes, volume.measurement_stale || state?.connectivity === "offline")}`
                : "Volume not created"}{" "}
              ·{" "}
              {grant
                ? "Approved for this release"
                : "Approval required before starting"}
            </p>
            {volume?.error_code && (
              <p role="alert" className="text-destructive">
                {volume.error_code}
              </p>
            )}
            {canOperate && (
              <div className="flex flex-wrap gap-2">
                {!volume && (
                  <button
                    className="button-secondary"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void change(
                        `/v1/robots/${installation.robot_id}/app-storage/volumes`,
                        "POST",
                        { name: requested.name },
                      )
                    }
                  >
                    Create volume
                  </button>
                )}
                {volume && !grant && (
                  <button
                    className="button-secondary"
                    type="button"
                    disabled={busy || !revision?.id}
                    onClick={() =>
                      void change(
                        `/v1/app-installations/${installation.id}/storage-grants/${volume.id}`,
                        "PUT",
                        { revision_id: revision?.id, access: requested.access },
                      )
                    }
                  >
                    Approve access
                  </button>
                )}
                {grant && (
                  <button
                    className="button-secondary"
                    type="button"
                    disabled={busy || active}
                    onClick={() =>
                      void change(
                        `/v1/app-installations/${installation.id}/storage-grants/${grant.id}`,
                        "DELETE",
                      )
                    }
                  >
                    Revoke access
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {active && (
        <p className="text-sm">Stop the App before revoking storage access.</p>
      )}
    </StudioSection>
  );
}

export function RobotStorage({
  robotId,
  token,
  canOperate,
}: {
  robotId: string;
  token: Token;
  canOperate: boolean;
}) {
  const { state, error, refresh } = useStorage(robotId, token);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const remove = async (volume: Volume) => {
    if (
      !window.confirm(
        `Permanently delete ${volume.scope} volume ${volume.name} and its data?`,
      )
    )
      return;
    setBusy(true);
    setActionError("");
    try {
      await apiFetch(
        token,
        `/v1/robots/${robotId}/app-storage/volumes/${volume.id}`,
        { method: "DELETE" },
      );
      await refresh();
    } catch (reason) {
      setActionError(
        reason instanceof Error ? reason.message : "Could not delete volume.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <StudioSection
      title="App storage"
      titleId="robot-app-storage"
      description="Robot-local volumes remain after runs and uninstall. Deletion permanently removes their data."
      actions={
        <button
          className="button-secondary"
          type="button"
          onClick={() => void refresh()}
        >
          Refresh
        </button>
      }
    >
      {error && <p role="alert">{error}</p>}
      {actionError && (
        <p role="alert" className="text-destructive">
          {actionError}
        </p>
      )}
      <p>
        {state?.connectivity === "offline" && "Robot offline · "}
        Free disk:{" "}
        {state
          ? measurement(state.free_bytes, state.disk_measurement_stale)
          : "Loading…"}
      </p>
      {state?.volumes
        .filter((volume) => volume.state !== "deleted")
        .map((volume) => {
          const granted = state.grants.filter(
            (grant) => grant.volume_id === volume.id,
          );
          return (
            <div className="border border-border p-3" key={volume.id}>
              <strong>
                {volume.scope === "private"
                  ? `/data · ${volume.installation_id}`
                  : `/shared/${volume.name}`}
              </strong>
              <p className="text-sm">
                {volume.scope} · {volume.state} ·{" "}
                {measurement(
                  volume.usage_bytes,
                  volume.measurement_stale || state.connectivity === "offline",
                )}
                {granted.length
                  ? ` · ${granted.length} active grant${granted.length === 1 ? "" : "s"}`
                  : ""}
              </p>
              {volume.error_code && (
                <p role="alert" className="text-destructive">
                  {volume.error_code}
                </p>
              )}
              {canOperate && volume.state !== "deleting" && (
                <button
                  className="button-secondary"
                  type="button"
                  disabled={busy || granted.length > 0}
                  onClick={() => void remove(volume)}
                >
                  Delete volume
                </button>
              )}
            </div>
          );
        })}
      {state?.volumes.length === 0 && <p>No App volumes allocated.</p>}
    </StudioSection>
  );
}
