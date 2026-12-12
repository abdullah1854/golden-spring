import type { buildHomeLists } from "./homeLists";

type Lists = ReturnType<typeof buildHomeLists>;
export type HomeProjectEntry = Lists["projects"][number];

export function projectPills(projects: Lists["projects"], selectedKey: string | undefined) {
  const ordered = projects.toSorted(
    (a, b) => Number(b.project.pinnedAt != null) - Number(a.project.pinnedAt != null),
  );
  const visible = ordered.slice(0, 4);
  const selected = ordered.find((entry) => entry.key === selectedKey);
  if (selected && !visible.includes(selected)) visible[visible.length - 1] = selected;
  return { visible, overflow: ordered.filter((entry) => !visible.includes(entry)) };
}

export function filterHomeLists(lists: Lists, selectedKey: string | undefined) {
  const selected = lists.projects.find((entry) => entry.key === selectedKey);
  if (!selected) return { ...lists, selected };
  const inProject = (row: Lists["moving"][number] | Lists["needsYou"][number]) =>
    row.thread.environmentId === selected.project.environmentId &&
    row.thread.projectId === selected.project.id;
  return {
    ...lists,
    selected,
    needsYou: lists.needsYou.filter(inProject),
    moving: lists.moving.filter(inProject),
    finished: selected.finished,
  };
}
