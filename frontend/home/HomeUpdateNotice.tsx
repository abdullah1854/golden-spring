import { T, useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { readHomePreference, writeHomePreference } from "./homePreferences";
import { frontendRecoverySteps, homeVersionMismatch } from "./homeVersion";

export function HomeUpdateNotice() {
  const mismatch = homeVersionMismatch(
    import.meta.env.VITE_HOME_FRONTEND_VERSION,
    useDesktopUpdateState()?.currentVersion,
  );
  return mismatch && <UpdateBanner key={mismatch.desktop} {...mismatch} />;
}

function UpdateBanner({ frontend, desktop }: { frontend: string; desktop: string }) {
  const gt = useGT();
  const key = `t3code:home:update-dismissed:${desktop}`;
  const [dismissed, setDismissed] = useState(() => readHomePreference(key) === "1");
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onError: (error) =>
      toastManager.add({
        type: "error",
        title: gt`Could not copy recovery steps`,
        description: error.message,
      }),
  });
  if (dismissed) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1 wrap-anywhere">{gt`Golden Spring targets ${{ frontend }}. Your app is ${{ desktop }}. Save drafts and choose View → Restore Bundled Frontend.`}</span>
      <Button
        size="xs"
        variant="outline"
        onClick={() => copyToClipboard(frontendRecoverySteps(desktop), undefined)}
      >
        {isCopied ? <T>Copied</T> : <T>Copy recovery steps</T>}
      </Button>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Dismiss update notice`}
        onClick={() => {
          writeHomePreference(key, "1");
          setDismissed(true);
        }}
      >
        <XIcon />
      </Button>
    </div>
  );
}
