import { useGT } from "gt-react";
import { ListTreeIcon } from "lucide-react";

import { useServerConfigs } from "../../state/entities";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../CommandPalette.logic";
import { toastManager } from "../ui/toast";
import {
  describeFileUngroupedResult,
  fileUngroupedThreadsNow,
  setAutoFileEnabled,
  useAutoFileEnabled,
} from "./useAutoFileThreads";

const NO_ITEMS: ReadonlyArray<CommandPaletteActionItem> = [];

/** The way out of automatic filing, and a one-off run over every ungrouped thread. */
export function useAutoFilePaletteItems(): ReadonlyArray<CommandPaletteActionItem> {
  const gt = useGT();
  const enabled = useAutoFileEnabled();
  const serverConfigs = useServerConfigs();
  // Groups exist only where a machine has Thread groups on.
  const groupsAvailable = [...serverConfigs.values()].some(
    (config) => config.settings?.threadGroupsEnabled === true,
  );
  if (!groupsAvailable) return NO_ITEMS;
  const searchTerms = ["file", "group", "thread groups", "project", "organize", "sort"];
  return [
    {
      kind: "action",
      value: "action:home-auto-file-threads",
      searchTerms: [...searchTerms, "automatic", "auto", "new threads"],
      title: enabled
        ? gt`Stop filing new threads into groups`
        : gt`File new threads into groups automatically`,
      icon: <ListTreeIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        setAutoFileEnabled(!enabled);
        toastManager.add({
          type: "info",
          title: enabled
            ? gt`New threads stay ungrouped on this device`
            : gt`New threads are filed into groups on this device`,
        });
      },
    },
    {
      kind: "action",
      value: "action:home-file-ungrouped-threads",
      searchTerms: [...searchTerms, "ungrouped", "all"],
      title: gt`File ungrouped threads into project groups`,
      icon: <ListTreeIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        const run = fileUngroupedThreadsNow();
        if (run === null) {
          toastManager.add({ type: "error", title: gt`Open the thread list and try again` });
          return;
        }
        toastManager.add({ type: "info", ...describeFileUngroupedResult(await run) });
      },
    },
  ];
}
