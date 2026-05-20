import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronUp, ChevronDown, X, CaseSensitive } from "lucide-react";

import { paneSearchers, useStore } from "@/store";
import { cn } from "@/lib/utils";

interface Props {
  paneId: string;
}

export function TerminalSearchOverlay({ paneId }: Props) {
  const open = useStore((s) => !!s.terminalSearchOpenByPaneId[paneId]);
  const close = useStore((s) => s.closeTerminalSearch);
  const [query, setQuery] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [open]);

  const findNext = useCallback(() => {
    const addon = paneSearchers.get(paneId);
    if (!addon || !query) return;
    addon.findNext(query, { caseSensitive, incremental: false });
  }, [paneId, query, caseSensitive]);

  const findPrev = useCallback(() => {
    const addon = paneSearchers.get(paneId);
    if (!addon || !query) return;
    addon.findPrevious(query, { caseSensitive, incremental: false });
  }, [paneId, query, caseSensitive]);

  useEffect(() => {
    if (!open || !query) return;
    const addon = paneSearchers.get(paneId);
    if (!addon) return;
    addon.findNext(query, { caseSensitive, incremental: true });
  }, [open, query, caseSensitive, paneId]);

  if (!open) return null;

  return (
    <div
      className="absolute right-3 top-2 z-10 flex items-center gap-1 rounded-md border border-border bg-card/95 px-2 py-1 text-xs shadow-md backdrop-blur"
      onClick={(e) => e.stopPropagation()}
    >
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (e.shiftKey) findPrev();
            else findNext();
          } else if (e.key === "Escape") {
            e.preventDefault();
            close(paneId);
          }
        }}
        placeholder="Search terminal…"
        className="w-44 bg-transparent px-1 py-0.5 outline-none placeholder:text-muted-foreground"
        aria-label="Terminal scrollback search"
      />
      <button
        type="button"
        onClick={() => setCaseSensitive((v) => !v)}
        className={cn(
          "rounded px-1 py-0.5 text-muted-foreground hover:bg-accent",
          caseSensitive && "bg-accent text-foreground",
        )}
        title="Match case"
        aria-pressed={caseSensitive}
      >
        <CaseSensitive className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={findPrev}
        className="rounded px-1 py-0.5 text-muted-foreground hover:bg-accent"
        title="Previous match (Shift+Enter)"
        aria-label="Find previous"
      >
        <ChevronUp className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={findNext}
        className="rounded px-1 py-0.5 text-muted-foreground hover:bg-accent"
        title="Next match (Enter)"
        aria-label="Find next"
      >
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => close(paneId)}
        className="rounded px-1 py-0.5 text-muted-foreground hover:bg-accent"
        title="Close (Esc)"
        aria-label="Close search"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
