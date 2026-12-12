import { T, useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { projectPills, type HomeProjectEntry } from "./homeProjects";

export function HomeProjectPills({
  projects,
  selectedKey,
  onSelect,
}: {
  projects: HomeProjectEntry[];
  selectedKey: string | undefined;
  onSelect: (key?: string) => void;
}) {
  const gt = useGT();
  const { visible, overflow } = projectPills(projects, selectedKey);
  function label(entry: HomeProjectEntry) {
    return (
      <>
        <span className="min-w-0 truncate">{entry.project.title}</span>
        {entry.needsYou > 0 && (
          <span
            aria-label={gt`${{ count: entry.needsYou }} need attention`}
            className="shrink-0 rounded-full bg-current/10 px-1.5 text-xs tabular-nums"
          >
            {entry.needsYou}
          </span>
        )}
      </>
    );
  }
  return (
    <div
      role="group"
      aria-label={gt`Filter by project`}
      className="mb-3 flex min-w-0 items-center gap-1.5"
    >
      <Button
        size="sm-pill"
        variant={selectedKey ? "ghost-muted" : "default"}
        aria-pressed={!selectedKey}
        onClick={() => onSelect()}
      >
        <T>All</T>
      </Button>
      {visible.map((entry) => (
        <div key={entry.key} className="min-w-0 max-w-40">
          <Button
            size="sm-pill"
            className="max-w-full"
            title={entry.project.title}
            variant={entry.key === selectedKey ? "default" : "outline"}
            aria-pressed={entry.key === selectedKey}
            onClick={() => onSelect(entry.key)}
          >
            {label(entry)}
          </Button>
        </div>
      ))}
      {overflow.length > 0 && (
        <Menu>
          <MenuTrigger render={<Button size="sm-pill" variant="ghost-muted" />}>
            <T>More</T>
            <ChevronDownIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            {overflow.map((entry) => (
              <MenuItem key={entry.key} onClick={() => onSelect(entry.key)}>
                {label(entry)}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      )}
    </div>
  );
}
