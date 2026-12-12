import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import { ChartNoAxesColumnIcon, CheckIcon, FolderIcon, HouseIcon, PlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { isElectron } from "../../env";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useThreadActions } from "../../hooks/useThreadActions";
import { cn } from "../../lib/utils";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useQuietThreadShells,
  useServerConfigs,
} from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { useUiStateStore } from "../../uiStateStore";
import { NoProjectsHero } from "../NoProjectsHero";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { HomeProjectPills } from "./HomeProjectPills";
import { HomeAskBox } from "./HomeAskBox";
import { HomeTimeline } from "./HomeTimeline";
import { HomeUpdateNotice } from "./HomeUpdateNotice";
import { filterHomeLists } from "./homeProjects";
import { HomeAttentionCard } from "./HomeAttentionCard";
import { HomeBriefCard } from "./HomeBriefCard";
import { buildHomeLists, type HomeReason } from "./homeLists";
import { HomeOngoing } from "./HomeOngoing";
import { HomeProviders } from "./HomeProviders";
import { buildHomeRecap, filterHomeRecap, localDayBounds } from "./homeRecap.logic";
import { HomeToday } from "./HomeToday";
import { HomeUsagePage } from "./HomeUsagePage";

export type HomeTab = "home" | "usage";

const reasonLabels = {
  approval: msg("Approval needed"),
  input: msg("Awaiting input"),
  plan: msg("Plan ready"),
  request: msg("Guest message"),
  limited: msg("Usage limit"),
  failed: msg("Run failed"),
  finished: msg("Finished since your visit"),
} satisfies Record<HomeReason, string>;

function HomeSummary({
  attention,
  running,
  finished,
}: {
  attention: number;
  running: number;
  finished: number;
}) {
  const gt = useGT();
  const locale = useLocale();
  if (attention === 0 && running === 0 && finished === 0) return <T>You're all caught up.</T>;
  const clauses = [
    attention === 0
      ? gt`Nothing needs your attention`
      : attention === 1
        ? gt`One thread needs you`
        : gt`${{ count: attention }} threads need you`,
    running === 0
      ? gt`nothing is running`
      : running === 1
        ? gt`one thread is running`
        : gt`${{ count: running }} threads are running`,
    finished === 0
      ? gt`there are no new completions`
      : finished === 1
        ? gt`one thread finished since your last visit`
        : gt`${{ count: finished }} threads finished since your last visit`,
  ];
  return <>{new Intl.ListFormat(locale).format(clauses)}.</>;
}

function SectionTitle({ children, count }: { children: ReactNode; count: number }) {
  return (
    <h2 className="mb-2 flex items-baseline gap-2 text-lg font-semibold tracking-tight">
      {children}
      <span className="text-sm font-normal tabular-nums text-muted-foreground">{count}</span>
    </h2>
  );
}

export function HomePage({
  projectKey,
  onSelectProject,
  tab: controlledTab,
  onSelectTab,
  selectedUsageDay: controlledUsageDay,
  onSelectUsageDay,
}: {
  projectKey: string | undefined;
  onSelectProject: (key?: string) => void;
  tab?: HomeTab;
  onSelectTab?: (tab: HomeTab) => void;
  selectedUsageDay?: string | undefined;
  onSelectUsageDay?: (day: string | undefined) => void;
}) {
  const [uncontrolledTab, setUncontrolledTab] = useState<HomeTab>("home");
  const [uncontrolledDay, setUncontrolledDay] = useState<string | undefined>(undefined);
  const activeTab = controlledTab ?? uncontrolledTab;
  const activeUsageDay = controlledUsageDay ?? uncontrolledDay;
  const selectTab = (next: HomeTab) => {
    setUncontrolledTab(next);
    onSelectTab?.(next);
  };
  const selectUsageDay = (next: string | undefined) => {
    setUncontrolledDay(next);
    onSelectUsageDay?.(next);
  };

  const projects = useProjects();
  const threads = useQuietThreadShells();
  const locale = useLocale();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const localVisits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const nowMinute = useNowMinute();
  const wakeClock = useSnoozeWakeClock(threads);
  const nowMs = Math.max(wakeClock, Date.parse(`${nowMinute}:00Z`));
  const now = new Date(nowMs).toISOString();
  const snoozeNow = new Date(wakeClock).toISOString();
  const baseLists = buildHomeLists({ projects, threads, localVisits, now: snoozeNow });
  const lists = filterHomeLists(baseLists, projectKey);
  // The minute tick moves nowMs past local midnight, so Today rolls over without a timer of its own.
  const recap = filterHomeRecap(
    buildHomeRecap({
      projects: baseLists.projects,
      threads,
      localVisits,
      now: snoozeNow,
      day: localDayBounds(nowMs),
    }),
    lists.selected,
  );
  const handleNewThread = useNewThreadHandler();
  const actions = useThreadActions();
  const configs = useServerConfigs();
  const gt = useGT();
  const messages = useMessages();
  const destination = lists.selected ?? lists.projects[0];
  if (activeTab === "home" && !destination) {
    return bootstrapped ? <NoProjectsHero notice={<HomeUpdateNotice />} /> : null;
  }
  const newThread = async (
    project: (typeof lists.projects)[number]["project"],
    prompt?: string,
  ) => {
    try {
      if (
        await handleNewThread(
          scopeProjectRef(project.environmentId, project.id),
          prompt === undefined ? undefined : { prompt },
        )
      )
        return;
    } catch {
      // The same retry is available on the project row for navigation and draft failures.
    }
    toastManager.add({ type: "error", title: gt`Couldn’t start a new thread` });
  };
  const hour = new Date(now).getHours();
  const linkClass =
    "flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 rounded-md px-2 py-2.5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt({ context: "the home screen" })`Home`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden"
    >
      <WorkspacePageHeader electron={isElectron} className="border-b text-sm font-medium">
        <nav
          aria-label={gt`Home pages`}
          className="flex items-center gap-1 [-webkit-app-region:no-drag]"
        >
          <button
            type="button"
            data-home-tab="home"
            aria-current={activeTab === "home" ? "page" : undefined}
            onClick={() => selectTab("home")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
              activeTab === "home"
                ? "bg-accent text-foreground ring-1 ring-border/70"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <HouseIcon className="size-3.5" aria-hidden />
            <T>Home</T>
          </button>
          <button
            type="button"
            data-home-tab="usage"
            aria-current={activeTab === "usage" ? "page" : undefined}
            onClick={() => selectTab("usage")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
              activeTab === "usage"
                ? "bg-accent text-foreground ring-1 ring-border/70"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <ChartNoAxesColumnIcon className="size-3.5" aria-hidden />
            <T>Usage</T>
          </button>
        </nav>
      </WorkspacePageHeader>
      <div className="@container scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
        {/* A dark backing for themes that paint artwork behind the app. On its own element:
            themes clear the background of this area's direct children. */}
        <div data-home-backing className="min-h-full bg-background/80">
          {activeTab === "usage" ? (
            <HomeUsagePage
              selectedDay={activeUsageDay}
              onSelectDay={selectUsageDay}
              threads={threads}
              projects={projects}
            />
          ) : destination ? (
            <div className="mx-auto max-w-7xl px-5 pt-8 pb-12 @md:px-8 @4xl:px-12">
              <header className="mb-5">
                <h1 className="text-4xl leading-none font-semibold tracking-tighter @md:text-5xl">
                  {hour < 12 ? (
                    <T>Good morning</T>
                  ) : hour < 18 ? (
                    <T>Good afternoon</T>
                  ) : (
                    <T>Good evening</T>
                  )}
                </h1>
                <time
                  dateTime={now}
                  className="mt-2 block text-base font-medium text-muted-foreground"
                >
                  {new Intl.DateTimeFormat(locale, {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                  }).format(nowMs)}
                </time>
                <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                  <HomeSummary
                    attention={lists.needsYou.length}
                    running={lists.moving.length}
                    finished={lists.finished}
                  />
                </p>
              </header>
              <HomeBriefCard threads={threads} projects={projects} nowMs={nowMs} />
              <HomeUpdateNotice />
              <HomeProjectPills
                projects={lists.projects}
                selectedKey={lists.selected?.key}
                onSelect={onSelectProject}
              />
              <HomeAskBox
                projectTitle={destination.project.title}
                onStart={(prompt) => newThread(destination.project, prompt)}
              />
              {/* Wide: the right column spans every row, and the last row takes whatever extra height
              it needs, so the left sections never gap. Narrow: the right column's sections join
              the single column, and `order` puts Moving before Ongoing and Providers after Today. */}
              <div className="grid items-start gap-x-10 gap-y-7 @5xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @5xl:grid-rows-[auto_auto_1fr]">
                <section className="min-w-0 @5xl:col-start-1 @5xl:row-start-1">
                  <SectionTitle count={lists.needsYou.length}>
                    <T>Needs you</T>
                  </SectionTitle>
                  {lists.needsYou.length === 0 ? (
                    <p className="flex items-center gap-2 border-t py-4 text-sm text-muted-foreground">
                      <CheckIcon aria-hidden className="size-4" />
                      <T>All caught up. Nothing needs your attention.</T>
                    </p>
                  ) : (
                    <ul className="divide-y border-y">
                      {lists.needsYou.map(({ key, thread, project, reason, at }) => (
                        <li key={key}>
                          <Link
                            to="/$environmentId/$threadId"
                            params={buildThreadRouteParams(
                              scopeThreadRef(thread.environmentId, thread.id),
                            )}
                            className={linkClass}
                          >
                            <div className="min-w-32 flex-1">
                              <span className="block truncate text-xs text-muted-foreground">
                                {project.title}
                              </span>
                              <span className="block truncate font-medium">{thread.title}</span>
                            </div>
                            <span className="text-xs">{messages(reasonLabels[reason])}</span>
                            <time
                              dateTime={at}
                              className="text-xs tabular-nums text-muted-foreground"
                            >
                              {formatRelativeTimeLabel(at, nowMs, messages)}
                            </time>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
                <div className="contents @5xl:col-start-2 @5xl:row-span-3 @5xl:row-start-1 @5xl:flex @5xl:min-w-0 @5xl:flex-col @5xl:gap-7">
                  {lists.needsYou.length > 0 && (
                    <aside aria-label={gt`Thread details`} className="grid min-w-0 gap-3">
                      {lists.needsYou.slice(0, 2).map((row) => (
                        <HomeAttentionCard
                          key={row.key}
                          row={row}
                          label={messages(reasonLabels[row.reason])}
                          actions={actions}
                          now={now}
                          supported={configs.has(row.thread.environmentId)}
                        />
                      ))}
                    </aside>
                  )}
                  <section className="order-2 min-w-0">
                    <SectionTitle count={recap.ongoing.length}>
                      <T>Ongoing</T>
                    </SectionTitle>
                    <HomeOngoing rows={recap.ongoing} nowMs={nowMs} />
                  </section>
                  <section className="order-2 min-w-0">
                    <SectionTitle count={recap.today.length}>
                      <T>Today</T>
                    </SectionTitle>
                    <HomeToday rows={recap.today} />
                  </section>
                </div>
                <div className="contents @5xl:col-start-1 @5xl:row-start-2 @5xl:flex @5xl:min-w-0 @5xl:flex-col @5xl:gap-7">
                  <section className="order-1 min-w-0">
                    <SectionTitle count={lists.moving.length}>
                      <T>Moving</T>
                    </SectionTitle>
                    <HomeTimeline threads={threads} moving={lists.moving} now={nowMs} />
                  </section>
                  <HomeProviders className="order-2" />
                </div>
                <section className="order-3 min-w-0 @5xl:col-start-1 @5xl:row-start-3">
                  <SectionTitle count={lists.projects.length}>
                    <T>Projects</T>
                  </SectionTitle>
                  <ul className="divide-y border-y">
                    {lists.projects.map(({ key, project, open, needsYou }) => (
                      <li key={key} className="flex items-center gap-3 px-2 py-3">
                        <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{project.title}</p>
                          <p className="text-xs text-muted-foreground">{gt`Open: ${{ open }} · Needs you: ${{ count: needsYou }}`}</p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          aria-label={gt`New thread in ${{ project: project.title }}`}
                          onClick={() => void newThread(project)}
                        >
                          <PlusIcon />
                          <T>New thread</T>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </section>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}
