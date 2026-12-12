import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import appCss from "../../index.css?inline";
import { render } from "../../../test/render";
import {
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useQuietThreadShells,
} from "../../state/entities";
import { applyThemeCss } from "../../themeCss";
import type { Project } from "../../types";
import { SidebarProvider } from "../ui/sidebar";
import { HomePage } from "./HomePage";

vi.mock("../../state/entities", { spy: true });

const web: Project = {
  id: ProjectId.make("web"),
  environmentId: EnvironmentId.make("local"),
  title: "web",
  workspaceRoot: "/projects/web",
  repositoryIdentity: null,
  defaultModelSelection: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  scripts: [],
};

// regression: a theme with artwork behind the app clears this area's own backgrounds, and Home's
// text sat straight on the artwork
it("keeps a dark backing behind Home under a theme that clears the area's backgrounds", async () => {
  using stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  document.documentElement.classList.add("dark");
  stack.defer(() => document.documentElement.classList.remove("dark"));
  applyThemeCss(
    "[data-slot=sidebar-inset],[data-slot=sidebar-inset]>div{background:rgba(0,0,0,0)}",
  );
  stack.defer(() => applyThemeCss(undefined));
  vi.mocked(useProjects).mockReturnValue([web]);
  vi.mocked(useQuietThreadShells).mockReturnValue([]);
  vi.mocked(useAllEnvironmentShellsBootstrapped).mockReturnValue(true);
  await using screen = await render(
    <SidebarProvider>
      <HomePage projectKey={undefined} onSelectProject={() => {}} />
    </SidebarProvider>,
    { router: "/" },
  );
  await expect.element(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();

  const backing = document.querySelector<HTMLElement>("[data-home-backing]");
  expect(backing).not.toBeNull();
  const scroller = backing!.parentElement!;
  expect(getComputedStyle(scroller).backgroundColor, "the theme rule did not apply").toBe(
    "rgba(0, 0, 0, 0)",
  );
  // Mostly opaque: the artwork may show through, never at full strength.
  const alpha = Number(
    /\/\s*([\d.]+)\)$|,\s*([\d.]+)\)$/
      .exec(getComputedStyle(backing!).backgroundColor)
      ?.slice(1)
      .find(Boolean) ?? "1",
  );
  expect(alpha).toBeGreaterThanOrEqual(0.75);
  expect(alpha).toBeLessThan(1);
  // It fills the visible area even when the content is short, and holds all of Home's content.
  expect(backing!.getBoundingClientRect().height).toBeGreaterThanOrEqual(scroller.clientHeight);
  expect(backing!.getBoundingClientRect().width).toBe(scroller.clientWidth);
  expect(backing!.contains(screen.getByRole("heading", { level: 1 }).element())).toBe(true);
});
