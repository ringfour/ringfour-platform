import type { BoardEvent, BoardRun } from "./TimelineBoard";

export function TimelineOverview({
  start,
  end,
  viewportStart,
  viewportEnd,
  runs,
  events,
  clock,
  onMove,
}: {
  start: number;
  end: number;
  viewportStart: number;
  viewportEnd: number;
  runs: BoardRun[];
  events: BoardEvent[];
  clock: (time: number) => string;
  onMove: (end: number) => void;
}) {
  const span = Math.max(1, end - start);
  const viewportSpan = viewportEnd - viewportStart;
  const width = Math.min(100, (viewportSpan / span) * 100);
  const left = Math.max(
    0,
    Math.min(100 - width, ((viewportStart - start) / span) * 100),
  );
  const sliderMin = start + viewportSpan / 2;
  const sliderMax = Math.max(sliderMin, end - viewportSpan / 2);
  const sliderValue = Math.max(
    sliderMin,
    Math.min(sliderMax, viewportStart + viewportSpan / 2),
  );
  return (
    <section className="timeline-overview" aria-label="Timeline overview">
      <h3>
        Overview <span>— {Math.round(span / 3_600_000)} hours</span>
      </h3>
      <div className="timeline-overview-row">
        <time dateTime={new Date(start).toISOString()}>{clock(start)}</time>
        <div className="timeline-overview-track">
          {runs.map((run) => {
            const from = Date.parse(run.created_at);
            const to = ["accepted", "queued", "preparing", "running"].includes(
              run.state,
            )
              ? Date.now()
              : Date.parse(run.updated_at ?? run.created_at);
            if (from > end || to < start) return null;
            const clipStart = Math.max(0, ((from - start) / span) * 100);
            const clipEnd = Math.min(100, ((to - start) / span) * 100);
            return (
              <span
                className="timeline-overview-run"
                data-state={run.state}
                key={run.id}
                style={{
                  left: `${clipStart}%`,
                  width: `${Math.max(0.3, clipEnd - clipStart)}%`,
                }}
                title={`${run.robot.name} · ${run.app}`}
              />
            );
          })}
          {events
            .filter((event) => {
              const time = Date.parse(event.occurred_at);
              return time >= start && time <= end;
            })
            .map((event) => (
              <span
                className="timeline-overview-event"
                data-kind={event.kind}
                key={event.event_id}
                style={{
                  left: `${((Date.parse(event.occurred_at) - start) / span) * 100}%`,
                }}
                title={event.label}
              />
            ))}
          <span
            className="timeline-overview-viewport"
            style={{ left: `${left}%`, width: `${width}%` }}
            aria-hidden="true"
          />
          <input
            type="range"
            min={sliderMin}
            max={sliderMax}
            step={1000}
            value={sliderValue}
            aria-label="Move timeline viewport"
            aria-valuetext={`${clock(viewportStart)} to ${clock(viewportEnd)}`}
            onChange={(event) =>
              onMove(Number(event.target.value) + viewportSpan / 2)
            }
          />
        </div>
        <time dateTime={new Date(end).toISOString()}>{clock(end)}</time>
      </div>
    </section>
  );
}
