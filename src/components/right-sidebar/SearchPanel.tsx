import { useMemo, type KeyboardEvent } from "react";
import { Loader2, Regex, Search as SearchIcon, X } from "lucide-react";

import { useStore } from "@/store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { SearchHit } from "@/types/ipc";

export function SearchPanel() {
  const query = useStore((s) => s.searchQuery);
  const opts = useStore((s) => s.searchOpts);
  const hits = useStore((s) => s.searchHits);
  const loading = useStore((s) => s.searchLoading);
  const error = useStore((s) => s.searchError);
  const activeProjectId = useStore((s) => s.activeProjectId);
  const setSearchQuery = useStore((s) => s.setSearchQuery);
  const setSearchOpts = useStore((s) => s.setSearchOpts);
  const runSearch = useStore((s) => s.runSearch);
  const clearSearch = useStore((s) => s.clearSearch);
  const openFileSmart = useStore((s) => s.openFileSmart);

  const grouped = useMemo(() => {
    const m = new Map<string, SearchHit[]>();
    for (const h of hits) {
      const arr = m.get(h.path) ?? [];
      arr.push(h);
      m.set(h.path, arr);
    }
    return Array.from(m.entries());
  }, [hits]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runSearch();
    }
  };

  if (!activeProjectId) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
        <SearchIcon className="h-6 w-6 opacity-40" />
        <div>No project selected</div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col">
      <div className="shrink-0 space-y-1.5 border-b border-sidebar-border p-2">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search in files…"
            className="h-7 px-7 text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={clearSearch}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              title="Clear"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          <OptionToggle
            active={!!opts.case_sensitive}
            onClick={() =>
              setSearchOpts({ case_sensitive: !opts.case_sensitive })
            }
            title="Match Case"
          >
            <span className="font-mono text-[10px]">Aa</span>
          </OptionToggle>
          <OptionToggle
            active={!!opts.whole_word}
            onClick={() => setSearchOpts({ whole_word: !opts.whole_word })}
            title="Whole Word"
          >
            <span className="font-mono text-[10px]">\b</span>
          </OptionToggle>
          <OptionToggle
            active={!!opts.regex}
            onClick={() => setSearchOpts({ regex: !opts.regex })}
            title="Regex"
          >
            <Regex className="h-3 w-3" />
          </OptionToggle>
          <Button
            size="sm"
            variant="default"
            className="ml-auto h-6 text-[11px]"
            onClick={() => void runSearch()}
            disabled={loading || !query.trim()}
          >
            {loading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              "Search"
            )}
          </Button>
        </div>

        {error && (
          <div className="text-[11px] text-destructive" title={error}>
            {error}
          </div>
        )}
        {!loading && !error && hits.length > 0 && (
          <div className="text-[10px] text-muted-foreground">
            {hits.length} hits · {grouped.length} files
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {!loading && hits.length === 0 && query.trim() && !error && (
          <div className="px-2 py-1 text-[11px] text-muted-foreground">
            No results
          </div>
        )}
        {grouped.map(([path, items]) => {
          const name = path.split("/").pop() ?? path;
          return (
            <div key={path} className="mb-1">
              <div
                className="truncate px-2 py-0.5 text-[11px] font-medium text-sidebar-foreground"
                title={path}
              >
                {name}
                <span className="ml-1 text-muted-foreground">
                  · {items.length}
                </span>
              </div>
              {items.map((h, idx) => (
                <button
                  key={`${path}:${h.line_no}:${idx}`}
                  type="button"
                  onClick={() => void openFileSmart(h.path)}
                  className="flex w-full items-baseline gap-2 px-3 py-0.5 text-left text-[11px] hover:bg-sidebar-accent/60"
                  title={`${h.path}:${h.line_no}`}
                >
                  <span className="shrink-0 font-mono text-muted-foreground">
                    {h.line_no}
                  </span>
                  <HighlightedLine
                    text={h.line_text}
                    start={h.col_start}
                    end={h.col_end}
                  />
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function OptionToggle({
  active,
  onClick,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex h-6 w-6 items-center justify-center rounded border transition-colors",
        active
          ? "border-primary bg-primary/15 text-primary"
          : "border-transparent text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground",
      )}
      title={title}
      aria-pressed={active}
    >
      {children}
    </button>
  );
}

function HighlightedLine({
  text,
  start,
  end,
}: {
  text: string;
  start: number;
  end: number;
}) {
  if (start < 0 || end <= start || end > text.length) {
    return <span className="truncate">{text}</span>;
  }
  return (
    <span className="truncate font-mono text-muted-foreground">
      {text.slice(0, start)}
      <mark className="rounded-sm bg-primary/30 px-0.5 text-foreground">
        {text.slice(start, end)}
      </mark>
      {text.slice(end)}
    </span>
  );
}
