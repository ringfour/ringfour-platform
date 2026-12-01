import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { StudioTime } from "@/components/StudioTime";
import { apiFetchAll } from "@/lib/api";
import { eventTitle, eventTone } from "@/lib/app-history";
import type { AppLogbookEvent } from "@/lib/apps";
import { resourcePath, useLocation } from "@/lib/location";
import { runStateLabel } from "@/views/RunStatus";
import "@/components/studio.css";
import {
  type BoardEvent,
  type BoardRun as Clip,
  TimelineBoard,
} from "./TimelineBoard";
import { TimelineOverview } from "./TimelineOverview";
import "./timeline-board.css";
import {
  type TimelineRobot as Robot,
  RunTimelineView,
  timelineGroupKind,
} from "./RunTimelineView";

type Marker = {
  event_id: string;
  robot_id: string;
  run_id: string | null;
  execution_id: string | null;
  type: string;
  occurred_at: string;
  received_at: string;
  actor_user_id?: string | null;
  payload: Record<string, unknown> & { message?: string; evidence?: unknown[] };
};
const eventLabel = (event: Marker) => {
  if (event.type === "app.run.failed") return "Run failed";
  if (event.type === "app.run.interrupted") return "Run interrupted";
  if (
    (Array.isArray(event.payload?.evidence) && event.payload.evidence.length) ||
    (event.type === "app.logbook.entry" &&
      typeof event.payload?.path === "string")
  )
    return "Evidence recorded";
  return eventTitle(event);
};
const eventKinds = {
  run: "Run lifecycle",
  interaction: "Decisions",
  settings: "Settings",
  robot: "Robot activity",
  evidence: "Evidence",
  failure: "Failures",
  note: "Other events",
  mixed: "Mixed events",
} as const;

function eventKind(event: Marker): keyof typeof eventKinds {
  if (eventTone(event) === "danger") return "failure";
  if (
    event.type.startsWith("app.artifact.") ||
    (Array.isArray(event.payload?.evidence) && event.payload.evidence.length) ||
    (event.type === "app.logbook.entry" &&
      typeof event.payload?.path === "string")
  )
    return "evidence";
  if (event.type.startsWith("human.interaction.")) return "interaction";
  if (event.type.startsWith("app.settings.")) return "settings";
  if (/^(?:robot|agent|device)\./.test(event.type)) return "robot";
  if (
    /^(?:app\.run|mission)\./.test(event.type) &&
    !event.type.includes(".logbook.")
  )
    return "run";
  return "note";
}

const hour = 3600000;
const liveLead = 180000;
const clock = (time: number) =>
  new Date(time).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
export function RunTimeline({
  robots,
  runs,
  workspace,
  token,
  preview = false,
  robotFilter,
  focusedRun,
  recordedEvents,
  memberNames = {},
}: {
  robots: Robot[];
  runs: Clip[];
  workspace: string;
  token: () => Promise<string>;
  preview?: boolean;
  robotFilter?: string;
  focusedRun?: Clip;
  recordedEvents?: AppLogbookEvent[];
  memberNames?: Record<string, string>;
}) {
  const query = useLocation().searchParams;
  const runStart = focusedRun ? Date.parse(focusedRun.created_at) : NaN;
  const runEnd =
    focusedRun &&
    !["running", "preparing", "queued", "accepted"].includes(focusedRun.state)
      ? Date.parse(focusedRun.updated_at ?? "")
      : Date.now();
  const latestRecorded = Math.max(
    0,
    ...runs
      .map((run) => Date.parse(run.updated_at ?? run.created_at))
      .filter(Number.isFinite),
  );
  const hasActive = runs.some((run) =>
    ["running", "queued", "preparing", "accepted"].includes(run.state),
  );
  const currentTime = Date.now();
  const recordedEnd =
    hasActive || !latestRecorded || latestRecorded > currentTime - 12 * 60000
      ? Math.max(currentTime, latestRecorded) + liveLead
      : latestRecorded + liveLead;
  const initialEnd =
    focusedRun && Number.isFinite(runEnd)
      ? runEnd
      : Number(query.get("until")) || recordedEnd;
  const initialHours = Number(query.get("hours"));
  const [end, setEnd] = useState(
    initialEnd > 0 && Number.isFinite(new Date(initialEnd).getTime())
      ? initialEnd
      : recordedEnd,
  );
  const [hours, setHours] = useState(
    focusedRun && Number.isFinite(runStart) && Number.isFinite(runEnd)
      ? Math.max(1 / 60, (runEnd - runStart) / hour)
      : initialHours > 0 &&
          Number.isFinite(initialHours * hour) &&
          Number.isFinite(
            new Date(
              (initialEnd || Date.now()) - initialHours * hour,
            ).getTime(),
          )
        ? initialHours
        : preview
          ? 6
          : 0.25,
  );
  const [overviewHours, setOverviewHours] = useState(6);
  const [overviewEnd, setOverviewEnd] = useState(initialEnd);
  const [follow, setFollow] = useState(
    !query.get("until") && hasActive && !focusedRun,
  );
  const [selection, select] = useState("");
  const [events, setEvents] = useState<Marker[] | null>(null);
  const [error, setError] = useState(false);
  const span = hours * hour;
  const start = end - span;
  useEffect(() => {
    if (!follow) return;
    const timer = window.setInterval(() => {
      const current = Date.now() + liveLead;
      setEnd(current);
      setOverviewEnd(current);
    }, 30000);
    return () => window.clearInterval(timer);
  }, [follow]);
  const focusedRunId = focusedRun?.id;
  useEffect(() => {
    let current = true;
    setError(false);
    if (recordedEvents) {
      setEvents(
        recordedEvents.map((event) => ({
          ...event,
          execution_id: event.run_id,
          payload: {
            ...event.payload,
            message:
              typeof event.payload.message === "string"
                ? event.payload.message
                : undefined,
            evidence: Array.isArray(event.payload.evidence)
              ? event.payload.evidence
              : undefined,
          },
        })),
      );
      return;
    }
    const range = new URLSearchParams();
    if (robotFilter) range.set("robot_id", robotFilter);
    if (focusedRunId) range.set("run_id", focusedRunId);
    apiFetchAll<Omit<Marker, "execution_id"> & { run_id: string | null }>(
      token,
      "/v1/organizations/" +
        encodeURIComponent(workspace) +
        "/app-logbook?" +
        range,
    )
      .then((items) => {
        if (current)
          setEvents(
            items
              .filter((e) => e.event_id)
              .map((e) => ({ ...e, execution_id: e.run_id })),
          );
      })
      .catch(() => {
        if (current) setError(true);
      });
    return () => {
      current = false;
    };
  }, [workspace, token, robotFilter, focusedRunId, recordedEvents]);
  const drag = useRef<{ x: number; end: number; width: number } | null>(null);
  const timelineElement = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const element = timelineElement.current;
    if (!element || preview) return;
    const wheel = (event: WheelEvent) => {
      const track = (event.target as Element).closest(
        ".timeline-lanes, .timeline-board-lane",
      );
      if (!track || !element.contains(track)) return;
      event.preventDefault();
      setFollow(false);
      if (event.ctrlKey || event.metaKey) {
        setHours((value) =>
          Math.min(
            168,
            Math.max(0.25, value * (event.deltaY > 0 ? 1.15 : 1 / 1.15)),
          ),
        );
      } else {
        setEnd(
          (value) =>
            value +
            ((event.deltaX || event.deltaY) * span) /
              Math.max(1, track.clientWidth),
        );
      }
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [preview, span]);
  const [trackPage, setTrackPage] = useState(0);
  const pages = Math.max(1, Math.ceil(robots.length / 40));
  const page = Math.min(trackPage, pages - 1);
  const tracks = preview
    ? robots.slice(0, 4)
    : robots.slice(page * 40, (page + 1) * 40);
  useEffect(() => {
    if (preview || follow) return;
    const location = new URL(window.location.href);
    location.searchParams.set("until", String(end));
    location.searchParams.set("hours", String(hours));
    window.history.replaceState(window.history.state, "", location);
  }, [preview, follow, end, hours]);
  const scopedEvents = (events ?? []).filter(
    (event) =>
      !(query.get("app_id") || query.get("state")) ||
      runs.some((run) => run.id === event.execution_id),
  );
  const timelineEvents: BoardEvent[] = scopedEvents.map((event) => ({
    event_id: event.event_id,
    robot_id: event.robot_id,
    run_id: event.execution_id,
    occurred_at: event.occurred_at,
    received_at: event.received_at,
    type: event.type,
    interactionId:
      typeof event.payload?.interaction_id === "string"
        ? event.payload.interaction_id
        : undefined,
    selectedLabel:
      typeof event.payload?.selected_label === "string"
        ? event.payload.selected_label
        : undefined,
    prompt:
      typeof event.payload?.prompt === "string"
        ? event.payload.prompt
        : undefined,
    actorName: event.actor_user_id
      ? memberNames[event.actor_user_id]
      : undefined,
    message: event.payload?.message,
    label: eventLabel(event),
    kind: eventKind(event),
  }));
  const boardEvents: BoardEvent[] = [...timelineEvents];
  for (const run of runs) {
    if (
      !["failed", "interrupted"].includes(run.state) ||
      boardEvents.some(
        (event) => event.run_id === run.id && event.kind === "failure",
      )
    )
      continue;
    const occurred = run.updated_at ?? run.created_at;
    boardEvents.push({
      event_id: `run-status:${run.id}`,
      robot_id: run.robot.id,
      run_id: run.id,
      occurred_at: occurred,
      received_at: occurred,
      type: "run.status",
      label: runStateLabel(run.state),
      kind: "failure",
      message:
        run.error?.message ?? `Run ${runStateLabel(run.state).toLowerCase()}`,
      derived: true,
    });
  }
  const chosenRun = runs.find((run) => run.id === selection);
  const chosenEvent = events?.find((event) => event.event_id === selection);
  function inspect(id: string) {
    setFollow(false);
    select(id);
  }
  const [customError, setCustomError] = useState("");
  function move(to: number) {
    setFollow(false);
    setEnd(to);
    const overviewSpan = Math.max(overviewHours, hours) * hour;
    if (to > overviewEnd) setOverviewEnd(to);
    else if (to - span < overviewEnd - overviewSpan)
      setOverviewEnd(to - span + overviewSpan);
    select("");
  }
  function zoom(factor: number) {
    const next = Math.min(168, Math.max(0.25, hours * factor));
    move(end + ((next - hours) * hour) / 2);
    setHours(next);
  }
  const now = Date.now();
  const visibleRuns = runs.filter((run) => {
    const left = Date.parse(run.created_at);
    const right = ["running", "queued", "preparing", "accepted"].includes(
      run.state,
    )
      ? now
      : Date.parse(run.updated_at ?? run.created_at);
    return left <= end && right >= start;
  });
  const overviewSpan = Math.max(overviewHours, hours) * hour;
  const overviewStart = overviewEnd - overviewSpan;
  const summaryHost =
    typeof document !== "undefined"
      ? document.getElementById("console-timeline-summary")
      : null;
  const toolbarHost =
    typeof document !== "undefined"
      ? document.getElementById("console-timeline-toolbar")
      : null;
  const toolbar = !preview ? (
    <div className="timeline-toolbar-content">
      <div className="timeline-tools">
        <label>
          Window{" "}
          <select
            value={overviewHours}
            onChange={(e) => {
              setOverviewHours(Number(e.target.value));
              setFollow(false);
            }}
          >
            {[1, 6, 24, 72]
              .sort((a, b) => a - b)
              .map((h) => (
                <option key={h} value={h}>
                  {Number(h.toFixed(2))} hours
                </option>
              ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => {
            const midnight = new Date();
            midnight.setHours(0, 0, 0, 0);
            const current = Date.now();
            setHours(Math.max(1 / 60, (current - midnight.getTime()) / hour));
            setOverviewEnd(current);
            move(current);
          }}
        >
          Today
        </button>
        <button
          type="button"
          aria-label="Pan earlier"
          onClick={() => move(end - span / 2)}
        >
          ←
        </button>
        <button
          type="button"
          aria-label="Pan later"
          onClick={() => move(end + span / 2)}
        >
          →
        </button>
        <button type="button" aria-label="Zoom in" onClick={() => zoom(0.5)}>
          +
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => zoom(2)}>
          −
        </button>
        <button
          type="button"
          onClick={() => {
            setEnd(Date.now() + liveLead);
            setOverviewEnd(Date.now() + liveLead);
            setFollow(true);
          }}
        >
          Jump to now
        </button>
        <label>
          <input
            type="checkbox"
            checked={follow}
            onChange={(e) => {
              setFollow(e.target.checked);
              if (e.target.checked) {
                setEnd(Date.now() + liveLead);
                setOverviewEnd(Date.now() + liveLead);
              }
            }}
          />{" "}
          Live follow
        </label>
      </div>
      <details>
        <summary>Custom time range</summary>
        <form
          className="timeline-tools"
          onSubmit={(e) => {
            e.preventDefault();
            const fields = new FormData(e.currentTarget);
            const from = Date.parse(String(fields.get("from")));
            const to = Date.parse(String(fields.get("to")));
            if (!(to > from)) {
              setCustomError("Choose an end after the start.");
              return;
            }
            setCustomError("");
            setHours((to - from) / hour);
            move(to);
          }}
        >
          <label>
            From <input required name="from" type="datetime-local" />
          </label>
          <label>
            To <input required name="to" type="datetime-local" />
          </label>
          <button type="submit">Apply range</button>
          {customError && <span role="alert">{customError}</span>}
        </form>
      </details>
    </div>
  ) : null;
  return (
    <section
      ref={timelineElement}
      className="studio-timeline"
      aria-label="Robot timeline"
    >
      {!preview && (
        <TimelineOverview
          start={overviewStart}
          end={overviewEnd}
          viewportStart={start}
          viewportEnd={end}
          runs={runs}
          events={boardEvents}
          clock={clock}
          onMove={move}
        />
      )}
      {!preview &&
        summaryHost &&
        createPortal(
          `${robots.length} ${robots.length === 1 ? "robot" : "robots"} · ${visibleRuns.length} ${visibleRuns.length === 1 ? "run" : "runs"} · ${visibleRuns.filter((run) => run.state === "failed").length} failed`,
          summaryHost,
        )}
      <header>
        <h2>
          {focusedRun
            ? "Run duration"
            : preview
              ? "Recent timeline"
              : "Robot timeline"}
        </h2>
        {preview && (
          <a
            href={
              resourcePath("timeline", "", workspace) +
              "&hours=" +
              hours +
              "&until=" +
              end +
              (robotFilter ? "&robot=" + encodeURIComponent(robotFilter) : "")
            }
          >
            Open full timeline →
          </a>
        )}
      </header>
      <p>
        {new Date(start).toLocaleDateString()} · {clock(start)} –{" "}
        {new Date(end).toLocaleDateString()} · {clock(end)} (
        {Intl.DateTimeFormat().resolvedOptions().timeZone})
      </p>
      {toolbarHost ? createPortal(toolbar, toolbarHost) : toolbar}
      {!preview && (
        <ul className="timeline-legend" aria-label="Event colors">
          {Object.entries(eventKinds).map(([kind, label]) => (
            <li key={kind} data-kind={kind}>
              {label}
            </li>
          ))}
        </ul>
      )}
      {!preview && (
        <p className="timeline-hint">
          Drag a track to pan · Scroll to pan · Ctrl or ⌘ + scroll to zoom
        </p>
      )}
      {preview ? (
        <RunTimelineView
          robots={tracks}
          runs={runs}
          events={timelineEvents}
          start={start}
          end={end}
          now={now}
          clock={clock}
          stateLabel={runStateLabel}
          robotHref={(robot) => resourcePath("robots", robot.id, workspace)}
          runHref={(run) => resourcePath("runs", run.id, workspace)}
          selectedEventId={selection}
          onSelectMarker={(_, id) => inspect(id)}
          lanePointerHandlers={{
            onPointerDown: (event) => {
              if (preview || event.target !== event.currentTarget) return;
              drag.current = {
                x: event.clientX,
                end,
                width: event.currentTarget.clientWidth,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
            },
            onPointerMove: (event) => {
              if (!drag.current) return;
              setFollow(false);
              setEnd(
                drag.current.end -
                  ((event.clientX - drag.current.x) * span) /
                    Math.max(1, drag.current.width),
              );
            },
            onPointerUp: (event) => {
              drag.current = null;
              if (event.currentTarget.hasPointerCapture?.(event.pointerId))
                event.currentTarget.releasePointerCapture(event.pointerId);
            },
          }}
          renderTrackDetails={(robot, groups) => (
            <>
              {Array.from(
                groups,
                ([key, { items: markers }]) =>
                  selection === "group:" + robot.id + ":" + key && (
                    <div
                      className="timeline-event-card"
                      data-kind={timelineGroupKind(markers)}
                      key={key}
                    >
                      <strong>
                        {markers.length} events near{" "}
                        {clock(Date.parse(markers[0].occurred_at))}
                      </strong>
                      <div className="timeline-event-list">
                        {markers.map((e) => (
                          <button
                            type="button"
                            key={e.event_id}
                            data-kind={e.kind}
                            onClick={() => inspect(e.event_id)}
                          >
                            {clock(Date.parse(e.occurred_at))} · {e.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ),
              )}
              {chosenEvent?.robot_id === robot.id && (
                <section
                  className="timeline-event-card"
                  data-kind={eventKind(chosenEvent)}
                  aria-label="Selected timeline event"
                >
                  <button
                    className="timeline-event-close"
                    type="button"
                    onClick={() => select("")}
                    aria-label="Close event card"
                  >
                    ×
                  </button>
                  <small>{eventLabel(chosenEvent)}</small>
                  <h3>{chosenEvent.payload?.message ?? chosenEvent.type}</h3>
                  <p>
                    Occurred <StudioTime value={chosenEvent.occurred_at} />
                  </p>
                  <p>
                    Received <StudioTime value={chosenEvent.received_at} />
                  </p>
                  {chosenEvent.execution_id && (
                    <a
                      href={resourcePath(
                        "runs",
                        chosenEvent.execution_id,
                        workspace,
                      )}
                    >
                      View run →
                    </a>
                  )}
                </section>
              )}
            </>
          )}
        />
      ) : (
        <TimelineBoard
          robots={tracks}
          runs={runs}
          events={boardEvents}
          start={start}
          end={end}
          now={now}
          clock={clock}
          stateLabel={runStateLabel}
          robotHref={(robot) => resourcePath("robots", robot.id, workspace)}
          runHref={(run) => resourcePath("runs", run.id, workspace)}
          runHrefById={(id) => resourcePath("runs", id, workspace)}
          selection={selection}
          onSelect={inspect}
          lanePointerHandlers={{
            onPointerDown: (event) => {
              if ((event.target as Element).closest("a, button, input")) return;
              drag.current = {
                x: event.clientX,
                end,
                width: event.currentTarget.clientWidth,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
            },
            onPointerMove: (event) => {
              if (!drag.current) return;
              move(
                drag.current.end -
                  ((event.clientX - drag.current.x) * span) /
                    Math.max(1, drag.current.width),
              );
            },
            onPointerUp: (event) => {
              drag.current = null;
              if (event.currentTarget.hasPointerCapture?.(event.pointerId))
                event.currentTarget.releasePointerCapture(event.pointerId);
            },
          }}
        />
      )}
      {!preview && pages > 1 && (
        <div className="timeline-tools">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setTrackPage(page - 1)}
          >
            Previous robots
          </button>
          <span>
            Page {page + 1} of {pages}
          </span>
          <button
            type="button"
            disabled={page === pages - 1}
            onClick={() => setTrackPage(page + 1)}
          >
            Next robots
          </button>
        </div>
      )}
      {!tracks.length && <p>No robots in this view.</p>}
      {preview && robots.length > tracks.length && (
        <small>
          {robots.length - tracks.length} more robots in the full timeline
        </small>
      )}
      {error && <small role="status">Event markers unavailable.</small>}
      {chosenRun && (
        <div className="timeline-inspector">
          <button type="button" onClick={() => select("")}>
            Close details
          </button>
          {chosenRun && (
            <>
              <h3>
                {chosenRun.app} {chosenRun.version && "v" + chosenRun.version}
              </h3>
              <p>
                {chosenRun.robot.name} · {runStateLabel(chosenRun.state)}
                {chosenRun.person && " · Started by " + chosenRun.person}
              </p>
              <p>
                Created <StudioTime value={chosenRun.created_at} />
              </p>
              {chosenRun.updated_at && (
                <p>
                  Last updated <StudioTime value={chosenRun.updated_at} />
                </p>
              )}
              <a href={resourcePath("runs", chosenRun.id, workspace)}>
                Open run →
              </a>
            </>
          )}
        </div>
      )}
    </section>
  );
}
