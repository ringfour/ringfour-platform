import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import type { App, AppRun, Installation, Revision, Robot } from "@/lib/apps";
import { InstalledAppsView } from "./InstalledAppsView";

afterEach(cleanup);

test("one App card links to its distinct robot installations and releases", () => {
  window.history.replaceState({}, "", "/apps?workspace=org");
  const app = {
    id: "app",
    name: "Camera Bot",
    app_key: "camera-bot",
    description: "Take a picture",
  } as App;
  const robots = [
    { id: "robot-a", name: "Atlas" },
    { id: "robot-b", name: "Groot" },
  ] as Robot[];
  const installations = [
    {
      id: "install-a",
      app_id: app.id,
      robot_id: robots[0].id,
      installed: { revision_id: "release-a" },
      candidate: null,
    },
    {
      id: "install-b",
      app_id: app.id,
      robot_id: robots[1].id,
      installed: { revision_id: "release-b" },
      candidate: null,
    },
  ] as Installation[];
  const props = {
    workspace: "org",
    apps: { [app.id]: app },
    robots,
    installations,
    revisionChoices: {
      [app.id]: [
        {
          id: "release-a",
          manifest: {
            release: "1.0",
            display: { description: "First release" },
          },
        },
        {
          id: "release-b",
          manifest: {
            release: "2.0",
            display: { description: "Second release" },
          },
        },
      ] as Revision[],
    },
    runs: [{ installation_id: "install-b", state: "running" }] as AppRun[],
    robotFilter: "",
    query: "",
    loading: false,
    error: "",
    onRetry: () => {},
  };
  const view = render(<InstalledAppsView {...props} />);

  expect(screen.getAllByRole("heading", { name: "Camera Bot" })).toHaveLength(
    1,
  );
  expect(
    screen.getByRole("link", { name: /Open App/ }).getAttribute("href"),
  ).toBe("/apps/app/overview?workspace=org");
  expect(
    screen
      .getByRole("link", { name: /Atlas.*Release 1.0/ })
      .getAttribute("href"),
  ).toBe("/apps/app/overview?workspace=org&installation=install-a");
  expect(
    screen
      .getByRole("link", { name: /Groot.*Release 2.0.*Running/ })
      .getAttribute("href"),
  ).toBe("/apps/app/overview?workspace=org&installation=install-b");

  view.rerender(<InstalledAppsView {...props} query="Groot" />);
  expect(screen.getAllByRole("heading", { name: "Camera Bot" })).toHaveLength(
    1,
  );
  expect(screen.getByText("2 robot installations")).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Atlas.*Release 1.0/ })).toBeNull();
  expect(screen.getByRole("link", { name: /Groot.*Release 2.0/ })).toBeTruthy();

  view.rerender(
    <InstalledAppsView {...props} robotFilter="robot-a" query="" />,
  );
  expect(
    screen.getByRole("link", { name: /Open App/ }).getAttribute("href"),
  ).toBe("/apps/app/overview?workspace=org");
  expect(screen.getByRole("link", { name: /Atlas.*Release 1.0/ })).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Groot.*Release 2.0/ })).toBeNull();
});
