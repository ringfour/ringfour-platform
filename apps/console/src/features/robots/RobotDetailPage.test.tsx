import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";

const token = vi.fn(async () => "token");
vi.mock("@auth0/auth0-react", () => ({
  useAuth0: () => ({ getAccessTokenSilently: token }),
}));

import { RobotDetailPage } from "@/features/robots/RobotDetailPage";

const json = (data: unknown, status = 200) => Response.json(data, { status });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("shows App inventory and starts the installed revision with an explicit binding", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  let development = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url === "/api/v1/robots/robot")
        return json({ id: "robot", name: "base101", organization_id: "org" });
      if (url === "/api/v1/robots/robot/app-status")
        return json({
          connectivity: "online",
          support: "supported",
          last_seen_at: "2026-11-20T08:00:00Z",
          daemon_version: "0.9.0",
          recommended_daemon_version: "1.0.0",
          recommended_agent_version: "1.0.0",
          inventory: {
            state: "available",
            attempted_at: "2026-11-20T08:00:00Z",
            current: {
              observed_at: "2026-11-20T08:00:00Z",
              source: {
                kind: "agent_welcome",
                agent_version: "0.9.0",
                profile: { name: "base101", model: "base101", version: "1" },
              },
              capabilities: [],
              instances: {},
            },
          },
        });
      if (url.endsWith("/app-development")) {
        const session = {
          session_id: "session",
          installation_id: "installation",
          expires_at: "2026-11-30T10:00:00Z",
          generation: 0,
        };
        if (init?.method === "POST") {
          development = true;
          return json(session);
        }
        return json({ session: development ? session : null });
      }
      if (
        url.endsWith("/app-development?expected_session_id=session") &&
        init?.method === "DELETE"
      ) {
        development = false;
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/app-installations"))
        return json({
          items: [
            {
              id: "installation",
              app_id: "app",
              robot_id: "robot",
              installed: {
                revision_id: "revision",
                configuration_revision_id: "configuration",
                image: "registry/app@sha256:abc",
                installed_at: "today",
                observed_at: "today",
              },
              candidate: null,
              last_observed_at: "today",
            },
          ],
          next_cursor: null,
        });
      if (url.includes("/app-runs?"))
        return json({ items: [], next_cursor: null });
      if (url.includes("/app-logbook?"))
        return json({ items: [], next_cursor: null });
      if (url === "/api/v1/apps/app")
        return json({
          id: "app",
          name: "Robot Check",
          description: "Read an IMU",
        });
      if (url === "/api/v1/app-installations/installation/start")
        return json(
          {
            operation_id: "operation",
            run_id: "run",
            installation_id: "installation",
          },
          202,
        );
      if (url === "/api/v1/app-operations/operation")
        return json({ id: "operation", state: "queued", phase: "queued" });
      return json({ error: { message: "unexpected" } }, 404);
    }),
  );
  render(
    <RobotDetailPage
      robotId="robot"
      workspaceRole="owner"
      onBack={() => {}}
      onManage={() => {}}
    />,
  );
  expect(await screen.findByText("Online")).toBeTruthy();
  const details = within(
    screen.getByRole("region", { name: "Device details" }),
  );
  expect(details.getByText(/Daemon 0\.9\.0/)).toBeTruthy();
  expect(details.getByText(/Agent 0\.9\.0/)).toBeTruthy();
  expect(
    details.getByRole("link", { name: "Daemon update available" }).title,
  ).toBe("Daemon 1.0.0 is available");
  expect(
    details.getByRole("link", { name: "Agent update available" }).title,
  ).toBe("Agent 1.0.0 is available");
  expect(await screen.findByRole("link", { name: "Robot Check" })).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Choose an App" }).getAttribute("href"),
  ).toBe("/apps?workspace=org&robot=robot");

  const toggle = screen.getByRole("switch", { name: "Development mode" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  const recentRuns = screen.getByRole("heading", { name: "Recent App runs" });
  expect(
    recentRuns.compareDocumentPosition(toggle) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  await userEvent.click(toggle);
  await screen.findByText(/Robot Check · source generation 0/);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  const startDevelopment = calls.find(
    (call) =>
      call.init?.method === "POST" && call.url.endsWith("/app-development"),
  );
  expect(JSON.parse(String(startDevelopment?.init?.body)).installation_id).toBe(
    "installation",
  );
  await userEvent.click(toggle);
  await screen.findByRole("combobox", { name: "Development App" });
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await userEvent.click(screen.getByRole("button", { name: "Start" }));
  expect(await screen.findByText(/Accepted/)).toBeTruthy();
  const start = calls.find((call) => call.url.endsWith("/start"));
  expect(JSON.parse(String(start?.init?.body))).toEqual({
    expected_revision_id: "revision",
    expected_configuration_revision_id: "configuration",
  });
  expect(
    (start?.init?.headers as Record<string, string> | undefined)?.[
      "Idempotency-Key"
    ],
  ).toBeTruthy();
});

test("an offline robot still offers cancellation of an accepted start", async () => {
  const calls: { path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (init?.method === "POST" && path.endsWith("/stop")) {
        calls.push({ path, body: JSON.parse(String(init.body)) });
        return json({ operation_id: "stop-operation" }, 202);
      }
      if (path === "/api/v1/robots/robot")
        return json({ id: "robot", name: "My Robot", organization_id: "org" });
      if (path.endsWith("/app-status"))
        return json({ connectivity: "offline", support: "not_negotiated" });
      if (path.endsWith("/app-installations"))
        return json({
          items: [
            {
              id: "installation",
              app_id: "app",
              robot_id: "robot",
              installed: {
                revision_id: "revision",
                configuration_revision_id: "configuration",
              },
              candidate: null,
            },
          ],
        });
      if (path.includes("/app-runs?"))
        return json({
          items: [
            {
              id: "run",
              installation_id: "installation",
              robot_id: "robot",
              state: "accepted",
              requested_at: new Date().toISOString(),
              snapshot: { app_id: "app", revision_id: "revision" },
            },
          ],
        });
      if (path.includes("/app-logbook?")) return json({ items: [] });
      if (path === "/api/v1/apps/app")
        return json({ id: "app", name: "My App", app_key: "my-app" });
      if (path === "/api/v1/app-revisions/revision")
        return json({ id: "revision", manifest: { release: "1.0.0" } });
      if (path.endsWith("/app-development")) return json({ session: null });
      if (path.includes("/app-compatibility"))
        return json({ status: "inventory_unavailable", missing_required: [] });
      if (path === "/api/v1/app-operations/stop-operation")
        return json({ id: "stop-operation", state: "queued", phase: "queued" });
      return json({ error: { message: "unexpected" } }, 404);
    }),
  );
  render(
    <RobotDetailPage
      robotId="robot"
      workspaceRole="operator"
      onBack={() => {}}
      onManage={() => {}}
    />,
  );
  const cancel = await screen.findByRole("button", { name: "Cancel start" });
  expect(cancel).toHaveProperty("disabled", false);
  await userEvent.click(cancel);
  expect(calls).toEqual([
    {
      path: "/api/v1/app-installations/installation/stop",
      body: { expected_run_id: "run" },
    },
  ]);
  expect(cancel).toHaveProperty("disabled", true);
});
