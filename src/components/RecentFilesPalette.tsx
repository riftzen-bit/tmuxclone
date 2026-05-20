import { useState } from "react";
import { FileText } from "lucide-react";

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { useStore } from "@/store";
import { useShortcut } from "@/hooks/useShortcut";

function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function RecentFilesPalette() {
  const [open, setOpen] = useState(false);
  const recentFiles = useStore((s) => s.recentFiles);
  const openFileSmart = useStore((s) => s.openFileSmart);
  const setView = useStore((s) => s.setView);

  useShortcut("palette.recentFiles", () => setOpen((v) => !v));

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="Recent files">
      <CommandInput placeholder="Search recent files…" />
      <CommandList>
        <CommandEmpty>No recent files.</CommandEmpty>
        {recentFiles.length > 0 && (
          <CommandGroup heading="Recent files">
            {recentFiles.map((path) => (
              <CommandItem
                key={path}
                value={path}
                onSelect={() => {
                  void openFileSmart(path);
                  setView("terminal");
                  setOpen(false);
                }}
              >
                <FileText className="mr-2 h-4 w-4" />
                <div className="flex min-w-0 flex-col">
                  <span className="truncate">{basename(path)}</span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {path}
                  </span>
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </CommandDialog>
  );
}
