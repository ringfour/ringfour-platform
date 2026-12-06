import { useEffect, useState } from "react";
import { StudioTime } from "@/components/StudioTime";
import {
  type AppOperation,
  type AppRun,
  readJson,
  type Token,
} from "@/lib/apps";
import { studioPath } from "@/lib/location";
import "./run-start-status.css";

/** Show only the result the Platform has recorded for this exact run. */
export function RunStartStatus({
  run,
  organizationId,
  token,
}: {
  run: AppRun;
  organizationId: string;
  token: Token;
}) {
  const [operation, setOperation] = useState<AppOperation | null>(null);
  const [readError, setReadError] = useState("");
  const [now, setNow] = useState(Date.now());
  const relevant =
    run.state === "accepted" ||
    run.state === "failed" ||
    run.state === "interrupted";
  useEffect(() => {
    if (!relevant) return;
    let active = true;
    let timer: number | undefined;
    setOperation(null);
    setReadError("");
    const load = async () => {
      try {
        const value = await readJson<AppOperation>(
          token,
          `/v1/app-operations/${run.start_operation_id}`,
        );
        if (!active) return;
        if (
          value.organization_id !== organizationId ||
          value.installation_id !== run.installation_id ||
          value.run_id !== run.id ||
          value.kind !== "start"
        )
          throw new Error("Start operation does not match this run.");
        setOperation(value);
        setReadError("");
      } catch (cause) {
        if (active) {
          setReadError(
            cause instanceof Error
              ? cause.message
              : "Start operation unavailable.",
          );
        }
      } finally {
        if (active && run.state === "accepted")
          timer = window.setTimeout(
            () => {
              setNow(Date.now());
              void load();
            },
            document.visibilityState === "visible" ? 5000 : 15000,
          );
      }
    };
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [
    organizationId,
    relevant,
    run.id,
    run.installation_id,
    run.start_operation_id,
    run.state,
    token,
  ]);

  if (!relevant) return null;
  const failure = run.failure ?? operation?.failure ?? null;
  const failed =
    run.state === "failed" ||
    run.state === "interrupted" ||
    operation?.state === "failed";
  const confirmedByOperation = Boolean(
    operation?.observed_at || operation?.state === "succeeded",
  );
  const elapsed = now - Date.parse(run.requested_at);
  const longWait =
    run.state === "accepted" && !confirmedByOperation && elapsed > 5 * 60_000;
  const title = failed
    ? run.state === "accepted"
      ? "Start operation failed; run result is pending"
      : run.state === "interrupted"
        ? run.started_at
          ? "App run interrupted"
          : "Start interrupted before the App ran"
        : run.started_at
          ? "App failed after starting"
          : "Start failed before the App ran"
    : confirmedByOperation
      ? "Start confirmed; run status is updating"
      : longWait
        ? "Start still unconfirmed"
        : "Waiting for start confirmation";
  const progress = operation?.acknowledged_at
    ? "The Daemon acknowledged the start request"
    : operation
      ? "The start request is queued for the Daemon"
      : "The start operation has not loaded";
  return (
    <section
      className="run-start-status"
      data-tone={failed ? "error" : longWait ? "attention" : "pending"}
      aria-label="Run status details"
      role={failed ? "alert" : "status"}
    >
      <h3>{title}</h3>
      {failed ? (
        <>
          <p>
            {failure?.message ??
              (run.state === "interrupted"
                ? "No interruption reason was reported by the robot."
                : "No failure reason was reported by the robot.")}
          </p>
          {(failure?.code || typeof run.exit_code === "number") && (
            <p className="run-start-status-facts">
              {failure?.code && <span>Code: {failure.code}</span>}
              {typeof run.exit_code === "number" && (
                <span>Exit code: {run.exit_code}</span>
              )}
            </p>
          )}
          <a
            href={studioPath("logbook", organizationId, run.id, {
              tab: "Output",
            })}
          >
            View run output →
          </a>
        </>
      ) : (
        <>
          <p>
            {progress}
            {operation?.acknowledged_at ? " at " : ""}
            {operation?.acknowledged_at && (
              <StudioTime value={operation.acknowledged_at} />
            )}
            .
            {operation?.acknowledged_at &&
              !confirmedByOperation &&
              " The robot has not reported whether the App started."}
          </p>
          {longWait && (
            <p>
              No start result or failure reason has been reported for this run.
            </p>
          )}
          {operation && (
            <p className="run-start-status-facts">
              Operation: {operation.state} · {operation.phase}
            </p>
          )}
          {readError && (
            <p className="run-start-status-facts">
              Operation status unavailable: {readError}
            </p>
          )}
        </>
      )}
    </section>
  );
}
