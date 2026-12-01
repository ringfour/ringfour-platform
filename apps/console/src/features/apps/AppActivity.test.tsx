import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AppActivity } from "./AppActivity";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("App activity keeps events from different robot installations separate", async () => {
  window.history.replaceState({}, "", "/apps/app/activity?workspace=org");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        items: [
          {
            event_id: "event-a",
            installation_id: "install-a",
            robot_id: "robot-a",
            run_id: null,
            app_id: "app",
            type: "app.installation.applied",
            occurred_at: "2026-12-01T10:00:00Z",
            payload: {},
          },
          {
            event_id: "event-b",
            installation_id: "install-b",
            robot_id: "robot-b",
            run_id: null,
            app_id: "app",
            type: "app.installation.applied",
            occurred_at: "2026-12-01T11:00:00Z",
            payload: {},
          },
        ],
      }),
    ),
  );
  render(
    <AppActivity
      appId="app"
      organizationId="org"
      robots={[
        { id: "robot-a", name: "Atlas" },
        { id: "robot-b", name: "Groot" },
      ]}
      runs={[]}
      token={async () => "token"}
    />,
  );
  const rows = await screen.findAllByRole("article");
  expect(rows).toHaveLength(2);
  expect(within(rows[0]).getByText("Groot")).toBeTruthy();
  expect(within(rows[1]).getByText("Atlas")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "App activity" })).toBeTruthy();
});
