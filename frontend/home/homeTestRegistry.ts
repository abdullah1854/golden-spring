import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { makeWindow } from "@t3tools/shared/usageFormat";
import { AuthDiagnosticsReadScope } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { environmentCatalog } from "../../connection/catalog";
import { environmentProjects } from "../../state/projects";
import { allEnvironmentShellsBootstrappedAtom } from "../../state/shell";
import { environmentThreadShells } from "../../state/threads";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import type { EnvironmentUsageStatus } from "../../state/usage";
import type { Project } from "../../types";
import { heatmapWindow, HEATMAP_MAX_WEEKS } from "./activityHeatmap.logic";

// Each browser scenario owns a fresh registry. Real hooks read a single in-memory environment.
export function homeTestRegistry(
  stack: DisposableStack,
  project: Project,
  threads: readonly EnvironmentThreadShell[],
  usage?: EnvironmentUsageStatus,
) {
  const { untilDay, timeZone } = makeWindow(1);
  const environmentId = project.environmentId;
  const input = heatmapWindow(untilDay, timeZone, HEATMAP_MAX_WEEKS);
  const registry = AtomRegistry.make({
    // Keep the seeded usage response available until the user opens the Usage tab.
    defaultIdleTTL: 60_000,
    initialValues: [
      Atom.initialValue(environmentProjects.projectsAtom, [project]),
      Atom.initialValue(environmentThreadShells.quietThreadShellsAtom, threads),
      Atom.initialValue(allEnvironmentShellsBootstrappedAtom, true),
      ...(usage?.summary
        ? [
            // Keep live environment discovery from replacing the in-memory presentation mid-click.
            [
              environmentCatalog.catalogAtom,
              AsyncResult.success({ isReady: true, entries: new Map() }),
              { skipInitialRun: true },
            ] as const,
            [
              environmentPresentations.presentationsAtom,
              new Map([
                [
                  environmentId,
                  { entry: { target: { label: usage.label } }, connection: { phase: "connected" } },
                ],
              ]),
            ] as const,
            [
              environmentSession.sessionStateAtom(environmentId),
              AsyncResult.success({ authenticated: true, scopes: [AuthDiagnosticsReadScope] }),
              { skipInitialRun: true },
            ] as const,
            [serverEnvironment.usageModelFilterAtom(environmentId), undefined] as const,
            [
              serverEnvironment.usageSummary({ environmentId, input }),
              AsyncResult.success(usage.summary),
              { skipInitialRun: true },
            ] as const,
          ]
        : []),
    ],
  });
  stack.defer(() => registry.dispose());
  return registry;
}
