import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import type { App, Installation, Revision, Robot } from "@/lib/apps";
import { AppDetailFrame } from "./AppDetailFrame";

afterEach(cleanup);

test("App details and robot installation details have distinct headings and tabs", async () => {
  window.history.replaceState({}, "", "/apps/app/overview?workspace=org");
  const app = {
    id: "app",
    name: "Camera Bot",
    description: "Take pictures",
  } as App;
  const robot = { id: "robot", name: "Groot" } as Robot;
  const installation = {
    id: "installation",
    robot_id: robot.id,
    installed: { revision_id: "release" },
  } as Installation;
  const revision = {
    id: "release",
    manifest: { release: "2.0", display: { description: "Camera on Groot" } },
  } as Revision;
  const props = {
    app,
    workspace: "org",
    installations: [installation],
    robots: [robot],
    targetRobotId: "",
    section: "overview",
    children: <p>Overview content</p>,
  };
  const view = render(<AppDetailFrame {...props} />);

  expect(
    screen.getByRole("heading", { level: 1, name: "Camera Bot" }),
  ).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();

  view.rerender(
    <AppDetailFrame {...props} selected={installation} revision={revision} />,
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "Camera Bot on Groot" }),
  ).toBeTruthy();
  expect(screen.getByText(/Installed release 2.0/)).toBeTruthy();
  expect(
    screen.getByRole("link", { name: "Settings" }).getAttribute("href"),
  ).toBe("/apps/app/settings?workspace=org&installation=installation");

  view.rerender(
    <AppDetailFrame
      {...props}
      section="settings"
      selected={installation}
      revision={revision}
    />,
  );
  await userEvent.selectOptions(
    screen.getByRole("combobox", { name: "Robot installation" }),
    "",
  );
  expect(window.location.pathname).toBe("/apps/app/overview");
  expect(window.location.search).toBe("?workspace=org");
});
