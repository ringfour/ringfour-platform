import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { AppEndpoint, AppRun } from "@/lib/apps";
import { AppLanEndpoints } from "./AppLanEndpoints";

afterEach(cleanup);

test.each(["192.168.1.42", "0.0.0.0"])(
  "LAN endpoints display the observed host port for %s and hide stale addresses",
  (hostIp) => {
    const now = new Date().toISOString();
    const declarations: AppEndpoint[] = [
      { name: "dashboard", port: 7860, protocol: "http" },
    ];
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
          host_ip: hostIp,
          host_port: 7860,
          state: "published",
          observed_at: now,
        },
      ],
    } as AppRun;
    const props = { declarations, now: Date.parse(now) };
    const view = render(<AppLanEndpoints {...props} latest={run} />);
    if (hostIp === "0.0.0.0") {
      expect(
        screen.getByText(/Use your robot’s IP with port 7860/),
      ).toBeTruthy();
      expect(screen.queryByRole("link", { name: "Open" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Copy URL" })).toBeNull();
    } else {
      const link = screen.getByRole("link", { name: "Open" });
      expect(link.getAttribute("href")).toBe("http://192.168.1.42:7860");
      expect(link.getAttribute("target")).toBe("_blank");
    }
    view.rerender(
      <AppLanEndpoints
        {...props}
        latest={{ ...run, received_at: "2020-01-01T00:00:00Z" }}
      />,
    );
    expect(screen.queryByRole("link", { name: "Open" })).toBeNull();
    expect(screen.getByText("Stale / unknown")).toBeTruthy();
    expect(screen.queryByText(/Use your robot’s IP/)).toBeNull();
  },
);
