import {
  Activity,
  Check,
  ChevronDown,
  CircleAlert,
  Clock3,
  FileText,
  MessageSquare,
  Settings2,
  X,
} from "lucide-react";
import { type HTMLAttributes, type ReactNode, useId, useState } from "react";
import { createPortal } from "react-dom";
import { StudioTime } from "@/components/StudioTime";
import type {
  TimelineMarker,
  TimelineRobot,
  TimelineRun,
} from "./RunTimelineView";

export type BoardEvent = TimelineMarker & {
  type: string;
  received_at: string;
  interactionId?: string;
  selectedLabel?: string;
  prompt?: string;
  actorName?: string;
  derived?: boolean;
};
export type BoardRun = TimelineRun & { error?: { message: string } | null };

type Props = {
  robots: TimelineRobot[];
  runs: BoardRun[];
  events: BoardEvent[];
  start: number;
  end: number;
  now: number;
  clock: (time: number) => string;
  stateLabel: (state: string) => string;
  robotHref: (robot: TimelineRobot) => string;
  runHref: (run: BoardRun) => string;
  runHrefById: (id: string) => string;
  selection: string;
  onSelect: (id: string) => void;
  lanePointerHandlers: Pick<
    HTMLAttributes<HTMLDivElement>,
    "onPointerDown" | "onPointerMove" | "onPointerUp"
  >;
};

const activeStates = new Set(["accepted", "queued", "preparing", "running"]);
const terminalStates = new Set([
  "succeeded",
  "failed",
  "stopped",
  "interrupted",
  "cancelled",
]);
const trackKinds = [
  "interaction",
  "settings",
  "robot",
  "evidence",
  "failure",
  "run",
  "note",
] as const;
const trackLabels: Record<(typeof trackKinds)[number], string> = {
  interaction: "Decisions",
  settings: "Settings",
  robot: "Robot activity",
  evidence: "Evidence",
  failure: "Failures",
  run: "Run lifecycle",
  note: "Other events",
};
const trackIcons: Record<(typeof trackKinds)[number], ReactNode> = {
  interaction: <MessageSquare size={15} aria-hidden="true" />,
  settings: <Settings2 size={15} aria-hidden="true" />,
  robot: <Activity size={15} aria-hidden="true" />,
  evidence: <FileText size={15} aria-hidden="true" />,
  failure: <CircleAlert size={15} aria-hidden="true" />,
  run: <Clock3 size={15} aria-hidden="true" />,
  note: <Activity size={15} aria-hidden="true" />,
};

function displayLabel(event: BoardEvent) {
  if (event.type === "human.interaction.answered")
    return `${event.selectedLabel ?? "Decision answered"}${event.actorName ? ` · ${event.actorName}` : ""}`;
  if (event.type === "human.interaction.requested") return "Decision requested";
  return event.message && event.message !== event.label
    ? event.message
    : event.label;
}

function ticks(start: number, end: number) {
  const minute = 60_000;
  const intervals = [1, 2, 5, 10, 15, 30, 60, 120, 360, 720, 1440];
  const interval =
    (intervals.find((value) => value * minute >= (end - start) / 15) ?? 1440) *
    minute;
  const result: number[] = [];
  for (
    let time = Math.ceil(start / interval) * interval;
    time <= end;
    time += interval
  )
    result.push(time);
  return result;
}

function groupEvents(items: BoardEvent[], start: number, end: number) {
  const groups = new Map<string, BoardEvent[]>();
  const span = end - start;
  for (const event of items) {
    const time = Date.parse(event.occurred_at);
    const bucket = Math.floor(((time - start) / span) * 50);
    const key = String(bucket);
    groups.set(key, [...(groups.get(key) ?? []), event]);
  }
  return [...groups].map(([bucket, events]) => ({
    id:
      events.length === 1
        ? events[0].event_id
        : `group:${events[0].robot_id}:${events[0].kind}:${bucket}`,
    events,
    time: Date.parse(events[0].occurred_at),
  }));
}

function runStatus(state: string) {
  if (state === "succeeded") return <Check size={17} aria-hidden="true" />;
  if (state === "failed" || state === "interrupted")
    return <X size={17} aria-hidden="true" />;
  return <Clock3 size={16} aria-hidden="true" />;
}

export function TimelineBoard({
  robots,
  runs,
  events,
  start,
  end,
  now,
  clock,
  stateLabel,
  robotHref,
  runHref,
  runHrefById,
  selection,
  onSelect,
  lanePointerHandlers,
}: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [popoverPosition, setPopoverPosition] = useState({ left: 12, top: 12 });
  const [tooltip, setTooltip] = useState<{
    id: string;
    heading: string;
    detail: string;
    left: number;
    top: number;
  } | null>(null);
  const tooltipId = useId();
  function selectEvent(id: string, element: HTMLElement) {
    const rect = element.getBoundingClientRect();
    const width = 280;
    setPopoverPosition({
      left:
        rect.right + width + 12 < window.innerWidth
          ? rect.right + 8
          : Math.max(
              12,
              Math.min(window.innerWidth - width - 12, rect.left - width - 8),
            ),
      top: Math.max(12, Math.min(window.innerHeight - 332, rect.top - 10)),
    });
    onSelect(id);
  }
  function showTooltip(
    element: HTMLElement,
    run: BoardRun,
    left: number,
    right: number,
  ) {
    const rect = element.getBoundingClientRect();
    setTooltip({
      id: run.id,
      heading: `${run.app}${run.version ? ` v${run.version}` : ""}`,
      detail: `${stateLabel(run.state)} · ${clock(left)} – ${activeStates.has(run.state) ? "Now" : clock(right)}`,
      left: Math.max(12, Math.min(rect.left, window.innerWidth - 272)),
      top:
        rect.bottom + 88 < window.innerHeight
          ? rect.bottom + 8
          : Math.max(8, rect.top - 88),
    });
  }
  const span = Math.max(1, end - start);
  const position = (time: number) => ((time - start) / span) * 100;
  const marks = ticks(start, end);
  const nowVisible = now >= start && now <= end;
  const grid = (
    <>
      {marks.map((time) => (
        <span
          className="timeline-board-rule"
          style={{ left: `${position(time)}%` }}
          key={time}
          aria-hidden="true"
        />
      ))}
      {nowVisible && (
        <span
          className="timeline-board-now"
          style={{ left: `${position(now)}%` }}
          aria-hidden="true"
        />
      )}
    </>
  );

  return (
    <div className="timeline-board-scroll">
      <section className="timeline-board" aria-label="Robot tracks">
        <div className="timeline-board-axis">
          <span>Robot</span>
          <div className="timeline-board-ruler">
            {marks.map((time) => (
              <span style={{ left: `${position(time)}%` }} key={time}>
                {clock(time)}
              </span>
            ))}
            {nowVisible && (
              <strong style={{ left: `${position(now)}%` }}>
                {clock(now)}
              </strong>
            )}
          </div>
        </div>
        {robots.map((robot) => {
          const robotRuns = runs
            .filter((run) => run.robot.id === robot.id)
            .map((run) => {
              const left = Date.parse(run.created_at);
              const right = activeStates.has(run.state)
                ? now
                : terminalStates.has(run.state) && run.updated_at
                  ? Date.parse(run.updated_at)
                  : left;
              return { run, left, right: Math.max(left, right) };
            })
            .filter((clip) => clip.left <= end && clip.right >= start)
            .sort((a, b) => a.left - b.left);
          const laneEnds: number[] = [];
          const clips = robotRuns.map((clip) => {
            let lane = laneEnds.findIndex((value) => value <= clip.left);
            if (lane < 0) lane = laneEnds.length;
            laneEnds[lane] = Math.max(clip.right, clip.left + span * 0.02);
            return { ...clip, lane };
          });
          const robotEvents = events.filter(
            (event) =>
              event.robot_id === robot.id &&
              Date.parse(event.occurred_at) >= start &&
              Date.parse(event.occurred_at) <= end,
          );
          const kinds = trackKinds.filter((kind) =>
            robotEvents.some((event) => event.kind === kind),
          );
          const open = !collapsed.has(robot.id);
          const robotHeight = Math.max(
            62,
            18 + Math.max(1, laneEnds.length) * 42,
          );
          const appNames = [...new Set(robotRuns.map(({ run }) => run.app))];
          return (
            <div className="timeline-board-robot-group" key={robot.id}>
              <div className="timeline-board-row timeline-board-robot-row">
                <div
                  className="timeline-board-label"
                  style={{ minHeight: robotHeight }}
                >
                  <div className="timeline-board-robot-name">
                    <button
                      type="button"
                      aria-label={`${open ? "Collapse" : "Expand"} ${robot.name} events`}
                      aria-expanded={open}
                      onClick={() =>
                        setCollapsed((value) => {
                          const next = new Set(value);
                          if (next.has(robot.id)) next.delete(robot.id);
                          else next.add(robot.id);
                          return next;
                        })
                      }
                    >
                      <ChevronDown size={18} aria-hidden="true" />
                    </button>
                    <a href={robotHref(robot)}>{robot.name}</a>
                  </div>
                  {appNames.length > 0 && (
                    <small title={appNames.join(", ")}>
                      {appNames.join(", ")}
                    </small>
                  )}
                </div>
                <div
                  className="timeline-board-lane"
                  style={{ height: robotHeight }}
                  {...lanePointerHandlers}
                >
                  {grid}
                  {clips.map(({ run, left, right, lane }) => {
                    const label = `${run.app}${run.version ? ` v${run.version}` : ""} · ${stateLabel(run.state)}`;
                    return (
                      <a
                        className="timeline-board-run"
                        data-state={run.state}
                        key={run.id}
                        href={runHref(run)}
                        aria-label={label}
                        aria-describedby={
                          tooltip?.id === run.id ? tooltipId : undefined
                        }
                        onMouseEnter={(event) =>
                          showTooltip(event.currentTarget, run, left, right)
                        }
                        onFocus={(event) =>
                          showTooltip(event.currentTarget, run, left, right)
                        }
                        onMouseLeave={() => setTooltip(null)}
                        onBlur={() => setTooltip(null)}
                        style={{
                          left: `${Math.max(0, position(left))}%`,
                          width: `${Math.max(0, Math.min(100, position(right)) - Math.max(0, position(left)))}%`,
                          top: 8 + lane * 42,
                        }}
                      >
                        {runStatus(run.state)}
                        <span>
                          {run.app}
                          {run.version ? ` · v${run.version}` : ""}
                        </span>
                      </a>
                    );
                  })}
                </div>
              </div>
              {open &&
                kinds.map((kind) => {
                  const items = robotEvents.filter(
                    (event) => event.kind === kind,
                  );
                  const groups = groupEvents(items, start, end);
                  const selected = groups.find(
                    (group) => group.id === selection,
                  );
                  const selectedSingle = items.find(
                    (event) => event.event_id === selection,
                  );
                  const selectedGroup =
                    selected ??
                    (selectedSingle
                      ? {
                          id: selectedSingle.event_id,
                          events: [selectedSingle],
                          time: Date.parse(selectedSingle.occurred_at),
                        }
                      : undefined);
                  const waits =
                    kind === "interaction"
                      ? items.flatMap((request) => {
                          if (
                            request.type !== "human.interaction.requested" ||
                            !request.interactionId
                          )
                            return [];
                          const terminal = events.find(
                            (event) =>
                              event.interactionId === request.interactionId &&
                              event.robot_id === robot.id &&
                              event.type !== request.type &&
                              Date.parse(event.occurred_at) >=
                                Date.parse(request.occurred_at),
                          );
                          const from = Date.parse(request.occurred_at);
                          const to = terminal
                            ? Date.parse(terminal.occurred_at)
                            : Math.min(now, end);
                          return to > from
                            ? [{ id: request.event_id, from, to }]
                            : [];
                        })
                      : [];
                  return (
                    <div
                      className="timeline-board-row timeline-board-event-row"
                      key={kind}
                    >
                      <div
                        className="timeline-board-label timeline-board-kind-label"
                        data-kind={kind}
                      >
                        {trackIcons[kind]}
                        <span>{trackLabels[kind]}</span>
                      </div>
                      <div
                        className="timeline-board-lane"
                        {...lanePointerHandlers}
                      >
                        {grid}
                        {waits.map((wait) => (
                          <span
                            className="timeline-board-wait"
                            key={wait.id}
                            style={{
                              left: `${Math.max(0, position(wait.from))}%`,
                              width: `${Math.max(0, Math.min(100, position(wait.to)) - Math.max(0, position(wait.from)))}%`,
                            }}
                            title="Awaiting a decision"
                          />
                        ))}
                        {groups.map((group) => {
                          const event = group.events[0];
                          const label =
                            group.events.length === 1
                              ? `${event.label}${event.message && event.message !== event.label ? `: ${event.message}` : ""}`
                              : `${group.events.length} ${trackLabels[kind].toLowerCase()} events`;
                          return (
                            <button
                              className="timeline-board-event"
                              type="button"
                              key={group.id}
                              data-kind={kind}
                              aria-label={label}
                              aria-pressed={selection === group.id}
                              title={`${label} · ${clock(group.time)}`}
                              onClick={(event) =>
                                selectEvent(group.id, event.currentTarget)
                              }
                              style={{
                                left: `${Math.max(0, Math.min(100, position(group.time)))}%`,
                                ...(position(group.time) > 80
                                  ? { transform: "translateX(-100%)" }
                                  : {}),
                              }}
                            >
                              <span className="timeline-board-event-dot" />
                              <span>
                                {group.events.length === 1
                                  ? displayLabel(event)
                                  : `${group.events.length} events`}
                              </span>
                            </button>
                          );
                        })}
                        {selectedGroup &&
                          createPortal(
                            <section
                              className="timeline-board-popover"
                              data-kind={kind}
                              aria-label="Selected timeline event"
                              style={popoverPosition}
                            >
                              <button
                                className="timeline-board-popover-close"
                                type="button"
                                onClick={() => onSelect("")}
                                aria-label="Close event card"
                              >
                                <X size={15} aria-hidden="true" />
                              </button>
                              {selectedGroup.events.length > 1 ? (
                                <>
                                  <small>
                                    {selectedGroup.events.length} events near{" "}
                                    {clock(selectedGroup.time)}
                                  </small>
                                  <div className="timeline-board-popover-list">
                                    {selectedGroup.events.map((event) => (
                                      <button
                                        type="button"
                                        key={event.event_id}
                                        onClick={() => onSelect(event.event_id)}
                                      >
                                        {clock(Date.parse(event.occurred_at))} ·{" "}
                                        {displayLabel(event)}
                                      </button>
                                    ))}
                                  </div>
                                </>
                              ) : (
                                <>
                                  <small>
                                    {selectedGroup.events[0].derived
                                      ? "Run status"
                                      : selectedGroup.events[0].label}
                                  </small>
                                  <h3>
                                    {selectedGroup.events[0].selectedLabel ??
                                      selectedGroup.events[0].prompt ??
                                      selectedGroup.events[0].message ??
                                      selectedGroup.events[0].label}
                                  </h3>
                                  <p>
                                    Occurred{" "}
                                    <StudioTime
                                      value={
                                        selectedGroup.events[0].occurred_at
                                      }
                                    />
                                  </p>
                                  {!selectedGroup.events[0].derived && (
                                    <p>
                                      Received{" "}
                                      <StudioTime
                                        value={
                                          selectedGroup.events[0].received_at
                                        }
                                      />
                                    </p>
                                  )}
                                  {selectedGroup.events[0].run_id && (
                                    <a
                                      href={runHrefById(
                                        selectedGroup.events[0].run_id,
                                      )}
                                    >
                                      View run →
                                    </a>
                                  )}
                                </>
                              )}
                            </section>,
                            document.body,
                          )}
                      </div>
                    </div>
                  );
                })}
            </div>
          );
        })}
      </section>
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
    </div>
  );
}
