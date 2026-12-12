import { T, useGT } from "gt-react";
import { PencilIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { readQuickPrompts, saveQuickPrompts } from "./homePreferences";

export function HomeQuickPrompts({ onPick }: { onPick: (prompt: string) => void }) {
  const gt = useGT();
  const [prompts, setPrompts] = useState(readQuickPrompts);
  const [editing, setEditing] = useState(false);
  const [original, setOriginal] = useState<string | null>(null);
  const [text, setText] = useState("");
  function update(next: string[]) {
    setPrompts(next);
    saveQuickPrompts(next);
    setOriginal(null);
    setText("");
  }
  const trimmed = text.trim();
  const canSave = trimmed.length > 0 && (!prompts.includes(trimmed) || trimmed === original);
  return (
    <div className="mt-2">
      <div className="flex items-start gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {prompts.map((prompt) => (
            <span key={prompt} className="inline-flex min-w-0 max-w-full items-center gap-0.5">
              <Button
                title={prompt}
                size="xs-pill"
                variant="outline"
                className="max-w-full"
                onClick={() => {
                  if (editing) {
                    setOriginal(prompt);
                    setText(prompt);
                  } else onPick(prompt);
                }}
              >
                <span className="truncate">{prompt}</span>
              </Button>
              {editing && (
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label={gt`Delete ${{ prompt }}`}
                  onClick={() => update(prompts.filter((item) => item !== prompt))}
                >
                  <Trash2Icon />
                </Button>
              )}
            </span>
          ))}
        </div>
        <Button
          size={editing ? "xs" : "icon-xs"}
          variant="ghost-muted"
          aria-label={editing ? gt`Finish editing prompts` : gt`Edit quick prompts`}
          aria-pressed={editing}
          onClick={() => {
            setEditing(!editing);
            setOriginal(null);
            setText("");
          }}
        >
          {editing ? <T>Done</T> : <PencilIcon />}
        </Button>
      </div>
      {editing && (
        <form
          className="mt-2 flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave)
              update(
                original === null
                  ? [...prompts, trimmed]
                  : prompts.map((prompt) => (prompt === original ? trimmed : prompt)),
              );
          }}
        >
          <Input
            size="sm"
            aria-label={gt`Prompt text`}
            placeholder={gt`New prompt`}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Button type="submit" variant="secondary" size="sm" disabled={!canSave}>
            {original === null ? <T>Add prompt</T> : <T>Save prompt</T>}
          </Button>
        </form>
      )}
    </div>
  );
}
