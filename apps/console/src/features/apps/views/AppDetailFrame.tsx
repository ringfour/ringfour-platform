// Shared header/tabs adapted from Lovable src/routes/apps.$appId.tsx (1b99764).

import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { PageHeading } from "@/components/PageHeading";
import { Publisher } from "@/features/apps/views/Publisher";
import type { App, Installation, Revision, Robot } from "@/lib/apps";
import { appPath, robotCredentialsPath, visit } from "@/lib/location";
import { StudioPage } from "@/views/StudioPage";
import { StudioTabs } from "@/views/StudioTabs";
import { StoreHeaderImage } from "./StoreHeaderImage";
export function AppDetailFrame({
  app,
  workspace,
  installations,
  robots,
  selected,
  targetRobotId,
  section,
  revision,
  operation,
  execution,
  endpoints,
  children,
}: {
  app: App;
  workspace: string;
  installations: Installation[];
  robots: Robot[];
  selected?: Installation;
  targetRobotId: string;
  section: string;
  revision?: Revision;
  operation?: string;
  execution?: ReactNode;
  endpoints?: ReactNode;
  children: ReactNode;
}) {
  const robot = robots.find((item) => item.id === selected?.robot_id);
  const selection =
    selected?.id ?? (targetRobotId ? `robot:${targetRobotId}` : "");
  return (
    <StudioPage
      heading={
        <PageHeading
          className="studio-resource-header"
          title={
            selected ? `${app.name} on ${robot?.name ?? "robot"}` : app.name
          }
          titleId="app-overview-title"
          description={
            selected
              ? (revision?.manifest.display.description ?? app.description)
              : app.description
          }
          metadata={
            <>
              {selected ? "Robot installation · " : "App · "}
              <Publisher app={app} workspace={workspace} />
              {selected && revision
                ? ` · ${selected.installed ? "Installed" : "Pending"} release ${revision.manifest.release}`
                : ""}
            </>
          }
          actions={
            <div className="studio-app-target">
              <label
                htmlFor="app-robot-select"
                className="text-xs font-medium text-muted-foreground"
              >
                Robot installation
              </label>
              <div className="relative">
                <select
                  id="app-robot-select"
                  value={selection}
                  onChange={(event) => {
                    const target = event.target.value;
                    const url = new URL(
                      appPath(
                        app.id,
                        workspace,
                        target.startsWith("robot:")
                          ? undefined
                          : target || undefined,
                        target && !target.startsWith("robot:")
                          ? section
                          : "overview",
                      ),
                      window.location.origin,
                    );
                    if (target.startsWith("robot:"))
                      url.searchParams.set("robot", target.slice(6));
                    if (!visit(url.pathname + url.search))
                      event.currentTarget.value = selection;
                  }}
                  className="studio-field appearance-none py-1.5 pl-3 pr-8 text-sm font-medium text-foreground"
                >
                  <option value="">Select a robot</option>
                  {installations.map((item) => (
                    <option key={item.id} value={item.id} className="bg-card">
                      {robots.find((robot) => robot.id === item.robot_id)
                        ?.name ?? "Robot"}
                      {item.removed_at
                        ? " · Removed"
                        : item.installed
                          ? ""
                          : " · Installing"}
                    </option>
                  ))}
                  {robots
                    .filter(
                      (robot) =>
                        !installations.some(
                          (item) =>
                            item.robot_id === robot.id && !item.removed_at,
                        ),
                    )
                    .map((robot) => (
                      <option
                        key={`robot:${robot.id}`}
                        value={`robot:${robot.id}`}
                        className="bg-card"
                      >
                        {robot.name} · Not installed
                      </option>
                    ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 text-muted-foreground -translate-y-1/2" />
              </div>
              {robot && (
                <a
                  href={robotCredentialsPath(robot.id, workspace)}
                  className="sr-only"
                >
                  Device credentials for {robot.name}
                </a>
              )}
            </div>
          }
        >
          <div className="studio-app-header-content">
            <StoreHeaderImage
              app={app}
              banner={revision?.manifest.display.banner}
              priority
            />
            {execution}
          </div>
          {endpoints}
        </PageHeading>
      }
    >
      <StudioTabs label="App sections">
        {(selected
          ? ["overview", "settings", "files", "activity"]
          : ["overview", "files", "activity"]
        ).map((tab) => (
          <a
            key={tab}
            href={
              appPath(app.id, workspace, selected?.id, tab) +
              (!selected && targetRobotId
                ? `&robot=${encodeURIComponent(targetRobotId)}`
                : "") +
              (operation ? `&operation=${encodeURIComponent(operation)}` : "")
            }
            aria-current={section === tab ? "page" : undefined}
          >
            {tab[0].toUpperCase() + tab.slice(1)}
          </a>
        ))}
      </StudioTabs>
      {children}
    </StudioPage>
  );
}
