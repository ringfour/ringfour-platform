import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { App, AppRun, Installation, Robot } from "@/lib/apps";
import { AppExecution } from "./AppExecution";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("an accepted start can be cancelled while the robot is offline", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path.endsWith("/app-status"))
        return Response.json({
          connectivity: "offline",
          support: "not_negotiated",
        });
      if (path.includes("/app-compatibility"))
        return Response.json({
          status: "inventory_unavailable",
          missing_required: [],
          missing_optional: [],
          missing_native: [],
        });
      if (path.endsWith("/app-operations/operation"))
        return Response.json({
          id: "operation",
          organization_id: "org",
          installation_id: "installation",
          run_id: "run",
          kind: "start",
          state: "accepted",
          phase: "accepted",
          acknowledged_at: new Date().toISOString(),
          failure: null,
        });
      return Response.json(
        { error: { message: "unexpected" } },
        { status: 404 },
      );
    }),
  );
  const app = { id: "app", name: "My App" } as App;
  const robot = { id: "robot", name: "My Robot" } as Robot;
  const installation = {
    id: "installation",
    robot_id: robot.id,
    installed: { revision_id: "release" },
  } as Installation;
  const run = {
    id: "run",
    organization_id: "org",
    start_operation_id: "operation",
    installation_id: installation.id,
    robot_id: robot.id,
    state: "accepted",
    requested_at: new Date().toISOString(),
  } as AppRun;
  const onAction = vi.fn();
  const props = {
    app,
    organizationId: "org",
    installation,
    installationCount: 1,
    robot,
    runs: [run],
    apps: { [app.id]: app },
    token: async () => "token",
    canOperate: true,
    canInstall: true,
    pendingOperation: true,
    onAction,
  };
  const view = render(<AppExecution {...props} />);
  const cancel = await screen.findByRole("button", { name: "Cancel start" });
  expect(
    await screen.findByText(/The Daemon acknowledged the start request/),
  ).toBeTruthy();
  expect(cancel).toHaveProperty("disabled", false);
  await userEvent.click(cancel);
  expect(onAction).toHaveBeenCalledWith("stop");

  view.rerender(<AppExecution {...props} pendingCancellation />);
  expect(screen.getByRole("button", { name: "Cancel start" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(screen.getByText(/Cancellation queued/)).toBeTruthy();
});
