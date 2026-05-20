import { useState } from "react";
import { ClipboardCopy } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useStore } from "@/store";

export function CopyPromptModal() {
  const copyPrompt = useStore((s) => s.copyPrompt);
  const closeCopyPrompt = useStore((s) => s.closeCopyPrompt);
  const copyPromptAndLaunch = useStore((s) => s.copyPromptAndLaunch);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const open = copyPrompt != null;

  const onOpenChange = (next: boolean) => {
    if (!next) {
      setError(null);
      closeCopyPrompt();
    }
  };

  const onCopyAndLaunch = async () => {
    setBusy(true);
    setError(null);
    try {
      await copyPromptAndLaunch();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(`Copy & launch failed: ${msg}`);
      setBusy(false);
    }
  };

  if (!copyPrompt) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent />
      </Dialog>
    );
  }

  const { role, cli } = copyPrompt;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{role.name}</DialogTitle>
          <DialogDescription>
            <span className="font-medium">{cli.display_name}</span> has no
            system-prompt flag — copy the role prompt and paste it as your
            first message after the CLI starts.
          </DialogDescription>
        </DialogHeader>

        <textarea
          readOnly
          value={role.system_prompt}
          className="h-64 w-full resize-none rounded-md border bg-muted/30 p-3 font-mono text-xs leading-relaxed text-foreground outline-none focus:ring-2 focus:ring-ring"
          onFocus={(e) => e.currentTarget.select()}
        />

        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button onClick={onCopyAndLaunch} disabled={busy}>
            <ClipboardCopy className="mr-2 h-4 w-4" />
            Copy & Open {cli.display_name}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
