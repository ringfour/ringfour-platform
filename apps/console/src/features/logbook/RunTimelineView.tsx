// Shared timeline rendering. The public website vendors this file for independent builds.
import {
  type FocusEvent,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  useId,
  useState,
} from "react";
import { createPortal } from "react-dom";

export type TimelineRobot = { id: string; name: string };
export type TimelineRun = {
  id: string;
  robot: TimelineRobot;
  app: string;
  version?: string | number;
  state: string;
  created_at: string;
  updated_at?: string;
  person?: string;
};
export type TimelineMarker = {
  event_id: string;
  robot_id: string;
  run_id: string | null;
  occurred_at: string;
  label: string;
  kind: string;
  message?: string;
};

export type TimelineMarkerGroups = Map<
  string,
  { lane: number; items: TimelineMarker[] }
>;

type TimelineViewProps = {
  robots: TimelineRobot[];
  runs: TimelineRun[];
  events: TimelineMarker[];
  start: number;
  end: number;
  now: number;
  clock: (time: number) => string;
  stateLabel: (state: string) => string;
  robotHref?: (robot: TimelineRobot) => string;
  runHref?: (run: TimelineRun) => string;
  selectedRunId?: string;
  selectedEventId?: string;
  onSelectRun?: (run: TimelineRun) => void;
  onSelectMarker?: (items: TimelineMarker[], selectionId: string) => void;
  lanePointerHandlers?: Pick<
    HTMLAttributes<HTMLDivElement>,
    "onPointerDown" | "onPointerMove" | "onPointerUp"
  >;
  renderTrackDetails?: (
    robot: TimelineRobot,
    groups: TimelineMarkerGroups,
  ) => ReactNode;
};

type TimelineTooltip = {
  id: string;
  heading: string;
  detail: string;
  left: number;
  top: number;
};
const activeStates = ["running", "preparing", "queued", "accepted"];

export function timelineGroupKind(events: TimelineMarker[]) {
  const kind = events[0].kind;
  return events.every((event) => event.kind === kind) ? kind : "mixed";
}

export function RunTimelineView({
  robots: tracks,
  runs,
  events,
  start,
  end,
  now,
  clock,
  stateLabel,
  robotHref,
  runHref,
  selectedRunId,
  selectedEventId,
  onSelectRun,
  onSelectMarker,
  lanePointerHandlers,
  renderTrackDetails,
}: TimelineViewProps) {
  const [tooltip, setTooltip] = useState<TimelineTooltip | null>(null);
  const tooltipId = useId();
  const span = end - start;
  const position = (time: number) =>
    Math.max(0, Math.min(100, ((time - start) * 100) / span));

  function selectMarker(items: TimelineMarker[], groupId: string) {
    setTooltip(null);
    onSelectMarker?.(items, items.length === 1 ? items[0].event_id : groupId);
  }

  function showTooltip(
    element: HTMLElement,
    id: string,
    heading: string,
    detail: string,
  ) {
    const rect = element.getBoundingClientRect();
    const width = Math.min(260, window.innerWidth - 24);
    setTooltip({
      id,
      heading,
      detail,
      left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
      top:
        rect.bottom + 88 < window.innerHeight
          ? rect.bottom + 8
          : Math.max(8, rect.top - 88),
    });
  }
  return (
    <>
      <div className="timeline-track timeline-axis">
        <span>Robot</span>
        <div>
          {[0, 0.5, 1].map((f) => (
            <small key={f}>{clock(start + span * f)}</small>
          ))}
        </div>
      </div>
      {tracks.map((robot) => {
        const clips = runs
          .filter((run) => run.robot.id === robot.id)
          .map((run) => {
            const left = Date.parse(run.created_at);
            const live = activeStates.includes(run.state);
            const knownEnd =
              [
                "succeeded",
                "stopped",
                "interrupted",
                "cancelled",
                "failed",
              ].includes(run.state) && !!run.updated_at;
            const right = live
              ? now
              : knownEnd
                ? Date.parse(run.updated_at ?? "")
                : left;
            return { run, left, right, uncertain: !live && !knownEnd };
          })
          .filter((c) => c.left <= end && c.right >= start)
          .sort((a, b) => a.left - b.left);
        const laneHeight = 48;
        const laneOffset = 24;
        const lanes: { id: string; app: string; end: number }[] = [];
        const placedClips = clips.map((clip) => {
          let lane = lanes.findIndex(
            (item) =>
              item.app === clip.run.app &&
              item.end <= Math.max(clip.left, start),
          );
          if (lane < 0) {
            lane = lanes.length;
            lanes.push({ id: clip.run.id, app: clip.run.app, end: 0 });
          }
          lanes[lane].end = Math.max(clip.right, clip.left + span * 0.025);
          return { ...clip, lane };
        });
        const trackHeight =
          laneOffset + Math.max(1, lanes.length) * laneHeight + 8;
        const markers = (events ?? []).filter(
          (e) =>
            e.robot_id === robot.id &&
            Date.parse(e.occurred_at) >= start &&
            Date.parse(e.occurred_at) <= end,
        );
        const groups: TimelineMarkerGroups = new Map();
        for (const marker of markers) {
          const lane =
            placedClips.find((clip) => clip.run.id === marker.run_id)?.lane ??
            0;
          const bucket = Math.min(
            11,
            Math.floor((position(Date.parse(marker.occurred_at)) * 12) / 100),
          );
          const key = lane + ":" + bucket;
          const existing = groups.get(key);
          if (existing) existing.items.push(marker);
          else groups.set(key, { lane, items: [marker] });
        }
        return (
          <div className="timeline-track" key={robot.id}>
            <div
              className="timeline-track-label"
              style={{ minHeight: trackHeight }}
            >
              {robotHref ? (
                <a href={robotHref(robot)} title={robot.name}>
                  {robot.name}
                </a>
              ) : (
                <span className="timeline-robot-name" title={robot.name}>
                  {robot.name}
                </span>
              )}
              {lanes.map((lane, index) => (
                <span
                  className="timeline-lane-name"
                  key={lane.id}
                  style={{ top: laneOffset + index * laneHeight + 20 }}
                  title={lane.app}
                >
                  {lane.app}
                </span>
              ))}
            </div>
            <div className="timeline-lanes" {...lanePointerHandlers}>
              <div
                className="timeline-rail"
                style={{ height: trackHeight - laneOffset }}
                aria-hidden="true"
              />
              {now >= start && now < end + 60000 && (
                <span
                  className="timeline-now"
                  style={{ left: position(now) + "%", height: trackHeight }}
                  title="Now"
                />
              )}
              {placedClips.map(({ run, left, right, uncertain, lane }) => {
                const label =
                  run.app +
                  (run.version ? " v" + run.version : "") +
                  " · " +
                  stateLabel(run.state) +
                  (uncertain ? " · End unknown" : "");
                const heading =
                  run.app + (run.version ? " v" + run.version : "");
                const detail = `${stateLabel(run.state)} · ${clock(left)} – ${activeStates.includes(run.state) ? "Now" : clock(right)}`;
                const clipProps = {
                  className: "timeline-clip",
                  "data-state": run.state,
                  "aria-label": label,
                  "aria-describedby":
                    tooltip?.id === run.id ? tooltipId : undefined,
                  onMouseEnter: (event: MouseEvent<HTMLElement>) =>
                    showTooltip(event.currentTarget, run.id, heading, detail),
                  onFocus: (event: FocusEvent<HTMLElement>) =>
                    showTooltip(event.currentTarget, run.id, heading, detail),
                  onMouseLeave: () => setTooltip(null),
                  onBlur: () => setTooltip(null),
                  style: {
                    left: position(left) + "%",
                    width: position(right) - position(left) + "%",
                    top: laneOffset + lane * laneHeight + 2,
                  },
                };
                return runHref ? (
                  <a key={run.id} href={runHref(run)} {...clipProps}>
                    {label}
                  </a>
                ) : (
                  <button
                    key={run.id}
                    type="button"
                    {...clipProps}
                    aria-pressed={selectedRunId === run.id}
                    onClick={() => {
                      setTooltip(null);
                      onSelectRun?.(run);
                    }}
                  >
                    {stateLabel(run.state)}
                  </button>
                );
              })}
              <div style={{ height: trackHeight }} />
              {groups.size > 0 && (
                <div
                  className="timeline-markers"
                  style={{ height: trackHeight }}
                >
                  {Array.from(groups, ([key, { lane, items }]) => (
                    <button
                      key={key}
                      type="button"
                      data-kind={timelineGroupKind(items)}
                      style={{
                        left:
                          Math.min(
                            98,
                            Math.max(
                              2,
                              position(Date.parse(items[0].occurred_at)),
                            ),
                          ) + "%",
                        top: laneOffset + lane * laneHeight + 35,
                      }}
                      aria-label={
                        items.length === 1
                          ? items[0].label +
                            (items[0].message &&
                            items[0].message !== items[0].label
                              ? ": " + items[0].message
                              : "")
                          : items.length +
                            " events near " +
                            clock(Date.parse(items[0].occurred_at))
                      }
                      aria-describedby={
                        tooltip?.id === `${robot.id}:${key}`
                          ? tooltipId
                          : undefined
                      }
                      onMouseEnter={(event) =>
                        showTooltip(
                          event.currentTarget,
                          `${robot.id}:${key}`,
                          items.length === 1
                            ? items[0].label
                            : `${items.length} events`,
                          items.length === 1
                            ? `${items[0].message ?? "Recorded event"} · ${clock(Date.parse(items[0].occurred_at))}`
                            : `Near ${clock(Date.parse(items[0].occurred_at))}`,
                        )
                      }
                      onFocus={(event) =>
                        showTooltip(
                          event.currentTarget,
                          `${robot.id}:${key}`,
                          items.length === 1
                            ? items[0].label
                            : `${items.length} events`,
                          items.length === 1
                            ? `${items[0].message ?? "Recorded event"} · ${clock(Date.parse(items[0].occurred_at))}`
                            : `Near ${clock(Date.parse(items[0].occurred_at))}`,
                        )
                      }
                      onMouseLeave={() => setTooltip(null)}
                      onBlur={() => setTooltip(null)}
                      aria-pressed={
                        selectedEventId ===
                        (items.length === 1
                          ? items[0].event_id
                          : "group:" + robot.id + ":" + key)
                      }
                      onClick={() =>
                        selectMarker(items, "group:" + robot.id + ":" + key)
                      }
                    >
                      {items.length === 1 ? "" : items.length}
                    </button>
                  ))}
                </div>
              )}
              {renderTrackDetails?.(robot, groups)}
            </div>
          </div>
        );
      })}
      {tooltip &&
        createPortal(
          <div
            id={tooltipId}
            className="timeline-floating-tooltip"
            role="tooltip"
            style={{ left: tooltip.left, top: tooltip.top }}
          >
            <strong>{tooltip.heading}</strong>
            <span>{tooltip.detail}</span>
          </div>,
          document.body,
        )}
    </>
  );
}
