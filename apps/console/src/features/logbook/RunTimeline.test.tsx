import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { RunTimeline } from "@/features/logbook/RunTimeline";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});
test("keeps simultaneous executions selectable and exposes the recorded event times", async () => {
  const end = Date.parse("2026-11-21T12:00:00Z");
  window.history.replaceState(
    null,
    "",
    "/runs?view=timeline&hours=6&until=" + end,
  );
  const robot = { id: "r", name: "Assembly robot" };
  const base = {
    robot,
    created_at: "2026-11-21T05:00:00Z",
    updated_at: "2026-11-21T11:00:00Z",
    app: "Inspection",
    version: 3,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        items: [
          {
            event_id: "evidence",
            run_id: "first",
            robot_id: "r",
            type: "mission.logbook.entry",
            payload: {
              message: "Inspection photo captured",
              evidence: ["00000000-0000-4000-8000-000000000001"],
            },
            occurred_at: "2026-11-21T08:10:00Z",
            received_at: "2026-11-21T08:10:10Z",
          },
          {
            event_id: "event",
            run_id: "first",
            robot_id: "r",
            type: "human.interaction.requested",
            payload: { message: "Inspect weld?", interaction_id: "review" },
            occurred_at: "2026-11-21T10:14:30Z",
            received_at: "2026-11-21T10:18:40Z",
          },
          {
            event_id: "answer",
            run_id: "first",
            robot_id: "r",
            actor_user_id: "operator",
            type: "human.interaction.answered",
            payload: {
              message: "Human interaction answered",
              interaction_id: "review",
              selected_label: "Continue inspection",
            },
            occurred_at: "2026-11-21T10:30:00Z",
            received_at: "2026-11-21T10:30:10Z",
          },
        ],
        next_cursor: null,
      }),
    ),
  );
  render(
    <RunTimeline
      workspace="org"
      memberNames={{ operator: "Cristian" }}
      robots={[robot]}
      token={async () => "test"}
      runs={[
        { ...base, id: "first", state: "succeeded" },
        { ...base, id: "second", state: "failed" },
        {
          ...base,
          id: "third",
          app: "Diagnostics",
          state: "succeeded",
          created_at: "2026-11-21T11:10:00Z",
          updated_at: "2026-11-21T11:30:00Z",
        },
      ]}
    />,
  );
  const first = screen.getByRole("link", {
    name: /Inspection v3 · Completed/,
  });
  const other = screen.getByRole("link", { name: /Inspection v3 · Failed/ });
  const differentMission = screen.getByRole("link", {
    name: /Diagnostics v3 · Completed/,
  });
  expect(first.style.top).not.toEqual(other.style.top);
  expect(first.style.top).toEqual(differentMission.style.top);
  expect(
    screen.getByRole("region", { name: "Timeline overview" }),
  ).toBeTruthy();
  fireEvent.focus(first);
  expect((await screen.findByRole("tooltip")).textContent).toContain(
    "Inspection v3",
  );
  fireEvent.blur(first);
  expect(first.getAttribute("href")).toBe("/runs/first?workspace=org");
  const decision = await screen.findByRole("button", {
    name: "Decision requested: Inspect weld?",
  });
  expect(screen.getAllByText("Decisions").length).toBeGreaterThan(1);
  expect(screen.getAllByText("Evidence").length).toBeGreaterThan(1);
  expect(screen.getAllByText("Failures").length).toBeGreaterThan(1);
  expect(screen.getByTitle("Awaiting a decision")).toBeTruthy();
  expect(screen.getByText("Continue inspection · Cristian")).toBeTruthy();
  expect(decision.dataset.kind).toBe("interaction");
  await userEvent.click(decision);
  expect(
    screen.getByRole("region", { name: "Selected timeline event" }),
  ).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Inspect weld?" })).toBeTruthy();
  expect(
    document.querySelector('time[datetime="2026-11-21T10:14:30Z"]'),
  ).toBeTruthy();
  expect(
    document.querySelector('time[datetime="2026-11-21T10:18:40Z"]'),
  ).toBeTruthy();
  await userEvent.click(
    screen.getByRole("button", { name: "Close event card" }),
  );
  expect(
    screen.queryByRole("region", { name: "Selected timeline event" }),
  ).toBeNull();
  const evidence = screen.getByRole("button", {
    name: "Evidence recorded: Inspection photo captured",
  });
  expect(evidence.dataset.kind).toBe("evidence");
  await userEvent.click(evidence);
  expect(
    screen.getByRole("heading", { name: "Inspection photo captured" }),
  ).toBeTruthy();
  await userEvent.click(
    screen.getByRole("button", { name: "Collapse Assembly robot events" }),
  );
  expect(screen.getAllByText("Decisions")).toHaveLength(1);
  await userEvent.click(
    screen.getByRole("button", { name: "Expand Assembly robot events" }),
  );
  expect(screen.getAllByText("Decisions")).toHaveLength(2);
});
