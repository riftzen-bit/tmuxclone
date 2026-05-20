import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { createPortal } from "react-dom";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface SectionMeta {
  id: string;
  label: string;
  icon?: ReactNode;
}

interface Ctx {
  filter: string;
  setFilter: (f: string) => void;
  activeId: string | null;
  setActiveId: (id: string | null) => void;
  registerSection: (m: SectionMeta) => void;
  unregisterSection: (id: string) => void;
  sections: SectionMeta[];
  registerRow: (sectionId: string, matched: boolean) => () => void;
  sectionMatchCount: Record<string, number>;
}

const SettingsCtx = createContext<Ctx | null>(null);

export function useSettingsCtx(): Ctx {
  const c = useContext(SettingsCtx);
  if (!c) throw new Error("SettingsCtx not provided");
  return c;
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [filter, setFilter] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [sections, setSections] = useState<SectionMeta[]>([]);
  const [sectionMatchCount, setSectionMatchCount] = useState<
    Record<string, number>
  >({});

  const registerSection = useCallback((m: SectionMeta) => {
    setSections((prev) => {
      if (prev.find((p) => p.id === m.id)) return prev;
      return [...prev, m];
    });
  }, []);
  const unregisterSection = useCallback((id: string) => {
    setSections((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const registerRow = useCallback((sectionId: string, matched: boolean) => {
    if (matched) {
      setSectionMatchCount((prev) => ({
        ...prev,
        [sectionId]: (prev[sectionId] ?? 0) + 1,
      }));
    }
    return () => {
      if (matched) {
        setSectionMatchCount((prev) => ({
          ...prev,
          [sectionId]: Math.max(0, (prev[sectionId] ?? 1) - 1),
        }));
      }
    };
  }, []);

  const value: Ctx = {
    filter,
    setFilter,
    activeId,
    setActiveId,
    registerSection,
    unregisterSection,
    sections,
    registerRow,
    sectionMatchCount,
  };

  return <SettingsCtx.Provider value={value}>{children}</SettingsCtx.Provider>;
}

export function SettingsSearch() {
  const { filter, setFilter } = useSettingsCtx();
  return (
    <div className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Search settings…"
        className="h-9 pl-8 pr-8"
      />
      {filter && (
        <button
          type="button"
          onClick={() => setFilter("")}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
          title="Clear"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

export function SettingsNav() {
  const { sections, activeId, sectionMatchCount, filter } = useSettingsCtx();
  return (
    <nav className="flex flex-col gap-0.5 py-2" aria-label="Settings sections">
      {sections.map((s) => {
        const matchCount = sectionMatchCount[s.id] ?? 0;
        const filterActive = filter.trim().length > 0;
        const dim = filterActive && matchCount === 0;
        return (
          <a
            key={s.id}
            href={`#${s.id}`}
            onClick={(e) => {
              e.preventDefault();
              const el = document.getElementById(s.id);
              el?.scrollIntoView({ behavior: "smooth", block: "start" });
            }}
            className={cn(
              "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors",
              activeId === s.id
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "text-muted-foreground hover:bg-sidebar-accent/40 hover:text-foreground",
              dim && "opacity-40",
            )}
          >
            {s.icon}
            <span className="truncate">{s.label}</span>
            {filterActive && matchCount > 0 && (
              <span className="ml-auto rounded-full bg-primary/15 px-1.5 text-[10px] font-medium text-primary">
                {matchCount}
              </span>
            )}
          </a>
        );
      })}
    </nav>
  );
}

export function SettingsSection({
  id,
  title,
  description,
  icon,
  action,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const {
    registerSection,
    unregisterSection,
    setActiveId,
    sectionMatchCount,
    filter,
  } = useSettingsCtx();
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    registerSection({ id, label: title, icon });
    return () => unregisterSection(id);
  }, [id, title, icon, registerSection, unregisterSection]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActiveId(id);
        }
      },
      { rootMargin: "-30% 0px -60% 0px", threshold: 0 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [id, setActiveId]);

  const matchCount = sectionMatchCount[id] ?? 0;
  const filterActive = filter.trim().length > 0;
  if (filterActive && matchCount === 0) return null;

  return (
    <section
      id={id}
      ref={ref}
      className="scroll-mt-20 border-b border-border/40 px-8 py-8 last:border-b-0"
    >
      <header className="mb-5 flex items-start justify-between gap-4">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            {icon}
            {title}
          </h2>
          {description && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {action}
      </header>
      <div className="space-y-1">{children}</div>
    </section>
  );
}

export function SettingRow({
  sectionId,
  title,
  description,
  control,
  searchTerms,
}: {
  sectionId: string;
  title: string;
  description?: string;
  control: ReactNode;
  searchTerms?: string;
}) {
  const { filter, registerRow } = useSettingsCtx();

  const matched = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    const hay = `${title} ${description ?? ""} ${searchTerms ?? ""}`.toLowerCase();
    return q.split(/\s+/).every((tok) => hay.includes(tok));
  }, [filter, title, description, searchTerms]);

  useEffect(() => {
    return registerRow(sectionId, matched);
  }, [sectionId, matched, registerRow]);

  if (!matched) return null;

  return (
    <div className="flex items-center justify-between gap-6 rounded-md px-1 py-2 hover:bg-card/30">
      <div className="min-w-0">
        <div className="text-sm text-foreground">{title}</div>
        {description && (
          <div className="text-[11px] text-muted-foreground">{description}</div>
        )}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

export function Toggle({
  value,
  onChange,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!value)}
      className={cn(
        "relative inline-flex h-5 w-9 items-center rounded-full transition-colors",
        value ? "bg-primary" : "bg-muted",
      )}
      aria-pressed={value}
      aria-label={value ? "On" : "Off"}
    >
      <span
        className={cn(
          "inline-block h-4 w-4 transform rounded-full bg-background shadow transition-transform",
          value ? "translate-x-4" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

export function NumberRange({
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  unit?: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseInt(e.target.value, 10))}
        className="w-40 accent-primary"
      />
      <span className="w-12 text-right font-mono text-xs tabular-nums text-muted-foreground">
        {value}
        {unit ? ` ${unit}` : ""}
      </span>
    </div>
  );
}

// Custom dropdown — WebKitGTK on Wayland renders native <select> options with
// a lime highlight and clipped text. Build our own button + popover instead.
export function Selector<T extends string>({
  value,
  onChange,
  options,
  disabled,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string }>;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [menu, setMenu] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const current = options.find((o) => o.value === value) ?? options[0];

  // The dropdown is rendered in a portal with fixed positioning so a scrolling
  // ancestor (e.g. the pane list) can never clip it.
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = rootRef.current?.getBoundingClientRect();
      if (r) setMenu({ top: r.bottom + 4, left: r.left, width: r.width });
    };
    place();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!rootRef.current?.contains(t) && !listRef.current?.contains(t)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={cn(
          "inline-flex h-8 min-w-[10rem] items-center justify-between gap-2 rounded-md bg-muted/50 px-2.5 text-xs text-foreground hover:bg-muted/70 focus:outline-none focus:ring-2 focus:ring-ring/50",
          disabled && "cursor-not-allowed opacity-40 hover:bg-muted/50",
        )}
      >
        <span className="truncate">{current?.label ?? ""}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </button>
      {open &&
        menu &&
        createPortal(
          <div
            ref={listRef}
            role="listbox"
            style={{
              position: "fixed",
              top: menu.top,
              left: menu.left,
              minWidth: menu.width,
            }}
            className="z-[60] overflow-hidden rounded-md border border-border/60 bg-popover text-popover-foreground shadow-lg"
          >
            <ul className="max-h-64 overflow-y-auto py-1">
              {options.map((o) => {
                const selected = o.value === value;
                return (
                  <li key={o.value}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        onChange(o.value);
                        setOpen(false);
                      }}
                      className={cn(
                        "flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors",
                        selected
                          ? "bg-accent/15 font-medium text-foreground"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      <Check
                        className={cn(
                          "h-3 w-3 shrink-0",
                          selected ? "opacity-100" : "opacity-0",
                        )}
                      />
                      <span className="truncate">{o.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>,
          document.body,
        )}
    </div>
  );
}
