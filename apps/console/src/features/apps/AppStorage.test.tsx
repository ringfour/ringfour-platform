import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Installation, Revision } from "@/lib/apps";
import { InstallationStorage } from "./AppStorage";

afterEach(() => vi.unstubAllGlobals());

test("an operator creates a declared volume and approves the exact installed release", async () => {
  const requests: { path: string; method: string; body?: string }[] = [];
  let created = false;
  let approved = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      requests.push({
        path,
        method: init?.method ?? "GET",
        body: init?.body?.toString(),
      });
      const data = path.endsWith("/app-storage")
        ? {
            volumes: created
              ? [
                  {
                    id: "volume",
                    installation_id: null,
                    scope: "shared",
                    name: "models",
                    state: "available",
                    error_code: null,
                    usage_bytes: 0,
                    measured_at: new Date().toISOString(),
                    measurement_stale: false,
                  },
                ]
              : [],
            grants: approved
              ? [
                  {
                    id: "grant",
                    volume_id: "volume",
                    installation_id: "installation",
                    revision_id: "release",
                    access: "read-only",
                  },
                ]
              : [],
            free_bytes: null,
            disk_observed_at: null,
            disk_measurement_stale: true,
          }
        : {};
      if (init?.method === "POST") created = true;
      if (init?.method === "PUT") approved = true;
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  render(
    <InstallationStorage
      installation={{ id: "installation", robot_id: "robot" } as Installation}
      revision={
        {
          id: "release",
          manifest: {
            storage: { shared: [{ name: "models", access: "read-only" }] },
          },
        } as Revision
      }
      token={async () => "token"}
      canOperate
      active={false}
    />,
  );
  expect(await screen.findByText(/Robot free disk: Unavailable/)).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Create volume" }));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Approve access" })).toBeTruthy(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Approve access" }));
  await waitFor(() =>
    expect(screen.getByText(/Approved for this release/)).toBeTruthy(),
  );
  expect(requests.find((request) => request.method === "PUT")).toEqual({
    path: "/api/v1/app-installations/installation/storage-grants/volume",
    method: "PUT",
    body: JSON.stringify({ revision_id: "release", access: "read-only" }),
  });
});
