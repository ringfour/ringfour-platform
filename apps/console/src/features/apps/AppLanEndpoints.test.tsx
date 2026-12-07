import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { AppRun, Installation, Revision } from "@/lib/apps";
import { AppLanEndpoints } from "./AppLanEndpoints";

afterEach(cleanup);

test("LAN endpoints use the observed host port and hides stale LAN links", () => {
  const now = new Date().toISOString();
  const installation = {
    id: "installation",
    lan_enabled: true,
    installed: { revision_id: "release" },
  } as Installation;
  const revision = {
    id: "release",
    manifest: {
      endpoints: [{ name: "dashboard", port: 7860, protocol: "http" }],
    },
  } as Revision;
  const run = {
    id: "run",
    installation_id: "installation",
    state: "running",
    requested_at: now,
    received_at: now,
    endpoints: [
      {
        name: "dashboard",
        port: 7860,
        protocol: "http",
        host_ip: "192.168.1.42",
        host_port: 32781,
        state: "published",
        observed_at: now,
      },
    ],
  } as AppRun;
  const props = {
    installation,
    declarations: revision.manifest.endpoints ?? [],
    now: Date.parse(now),
    canOperate: true,
    onChanged: vi.fn(),
    token: async () => "token",
  };
  const view = render(<AppLanEndpoints {...props} latest={run} />);
  const link = screen.getByRole("link", { name: "Open" });
  expect(link.getAttribute("href")).toBe("http://192.168.1.42:32781");
  expect(link.getAttribute("target")).toBe("_blank");
  view.rerender(
    <AppLanEndpoints
      {...props}
      latest={{ ...run, received_at: "2020-01-01T00:00:00Z" }}
    />,
  );
  expect(screen.queryByRole("link", { name: "Open" })).toBeNull();
  expect(screen.getByText("Stale / unknown")).toBeTruthy();
});
