import { useGT } from "gt-react";
import { ArrowUpIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";
import { HomeQuickPrompts } from "./HomeQuickPrompts";

export function HomeAskBox({
  projectTitle,
  onStart,
}: {
  projectTitle: string;
  onStart: (prompt: string) => Promise<void>;
}) {
  const gt = useGT();
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="mb-7">
      <form
        className="rounded-xl border bg-card p-3 focus-within:border-ring"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!prompt.trim() || busy) return;
          setBusy(true);
          await onStart(prompt);
          setBusy(false);
        }}
      >
        <Textarea
          ref={textarea}
          unstyled
          rows={2}
          className="flex w-full"
          aria-label={gt`Ask anything…`}
          placeholder={gt`Ask anything…`}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.keyCode !== 229
            ) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="mt-1 flex items-center justify-between gap-2 pl-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">{gt`Starts in ${{ project: projectTitle }}`}</span>
          <Button
            type="submit"
            size="icon-sm-pill"
            aria-label={gt`Open in a new thread`}
            disabled={busy || !prompt.trim()}
          >
            <ArrowUpIcon />
          </Button>
        </div>
      </form>
      <HomeQuickPrompts
        onPick={(value) => {
          setPrompt(value);
          textarea.current?.focus();
        }}
      />
    </div>
  );
}
