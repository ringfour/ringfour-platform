import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { AppRun } from "@/lib/apps";
import { RunStartStatus } from "./RunStartStatus";

const token = async () => "test";
const requestedAt = new Date(Date.now() - 10 * 60_000).toISOString();
const run: AppRun = {
  id: "run",
  organization_id: "org",
  robot_id: "robot",
  installation_id: "installation",
  start_operation_id: "operation",
  snapshot: {
    app_id: "app",
    revision_id: "revision",
    publisher_organization_id: "org",
    configuration_revision_id: "configuration",
    configuration: {},
    image: "registry/app@sha256:abc",
  },
  state: "accepted",
  requested_by: "operator",
  requested_at: requestedAt,
  started_at: null,
  ended_at: null,
  observed_at: null,
  exit_code: null,
  failure: null,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("explains an acknowledged start without inventing a failure reason", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        id: "operation",
        organization_id: "org",
        robot_id: "robot",
        installation_id: "installation",
        run_id: "run",
        kind: "start",
        state: "accepted",
        phase: "accepted",
        acknowledged_at: requestedAt,
        failure: null,
      }),
    ),
  );
  render(<RunStartStatus run={run} organizationId="org" token={token} />);
  expect(
    await screen.findByRole("heading", { name: "Start still unconfirmed" }),
  ).toBeTruthy();
  expect(
    await screen.findByText(/The Daemon acknowledged the start request/),
  ).toBeTruthy();
  expect(
    screen.getByText(/No start result or failure reason has been reported/),
  ).toBeTruthy();
  expect(screen.getByText("Operation: accepted · accepted")).toBeTruthy();
});

test("shows the recorded start failure code and does not trust a different run", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        id: "operation",
        organization_id: "other-org",
        installation_id: "installation",
        run_id: "other-run",
        kind: "start",
        state: "failed",
        failure: { code: "pull_failed", message: "Wrong run failure" },
      }),
    ),
  );
  render(
    <RunStartStatus
      run={{
        ...run,
        state: "failed",
        failure: { code: "deadline_exceeded", message: "Start timed out" },
      }}
      organizationId="org"
      token={token}
    />,
  );
  expect(
    screen.getByRole("heading", { name: "Start failed before the App ran" }),
  ).toBeTruthy();
  expect(screen.getByText("Start timed out")).toBeTruthy();
  expect(screen.getByText("Code: deadline_exceeded")).toBeTruthy();
  expect(screen.queryByText("Wrong run failure")).toBeNull();
  expect(
    screen.getByRole("link", { name: "View run output →" }),
  ).toHaveProperty("href", expect.stringContaining("/runs/run?"));
});

test("shows a failed start operation while the run is still accepted", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        id: "operation",
        organization_id: "org",
        robot_id: "robot",
        installation_id: "installation",
        run_id: "run",
        kind: "start",
        state: "failed",
        phase: "failed",
        acknowledged_at: requestedAt,
        failure: {
          code: "pull_failed",
          message: "Image could not be pulled",
        },
      }),
    ),
  );
  render(<RunStartStatus run={run} organizationId="org" token={token} />);
  expect(
    await screen.findByRole("heading", {
      name: "Start operation failed; run result is pending",
    }),
  ).toBeTruthy();
  expect(screen.getByText("Image could not be pulled")).toBeTruthy();
  expect(screen.getByText("Code: pull_failed")).toBeTruthy();
});
