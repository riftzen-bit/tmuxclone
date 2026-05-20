import { useMemo } from "react";
import {
  Bot,
  Cpu,
  ExternalLink,
  RefreshCw,
  Terminal as TerminalIcon,
  Wrench,
} from "lucide-react";

import { useStore } from "@/store";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { DetectedTool } from "@/types/ipc";
import { SettingsSection } from "../SettingsShell";

const SECTION_ID = "tools";

const CATEGORY_LABEL: Record<DetectedTool["category"], string> = {
  ai: "AI agents",
  dev: "Dev tools",
  shell: "Shells",
  emulator: "External terminals",
};

const CATEGORY_ICON: Record<DetectedTool["category"], typeof TerminalIcon> = {
  ai: Bot,
  dev: Cpu,
  shell: TerminalIcon,
  emulator: ExternalLink,
};

export function ToolsSection() {
  const detectedTools = useStore((s) => s.detectedTools);
  const detectingTools = useStore((s) => s.detectingTools);
  const loadDetectedTools = useStore((s) => s.loadDetectedTools);

  const grouped = useMemo(() => {
    const m = new Map<DetectedTool["category"], DetectedTool[]>();
    for (const t of detectedTools) {
      const arr = m.get(t.category) ?? [];
      arr.push(t);
      m.set(t.category, arr);
    }
    return m;
  }, [detectedTools]);

  return (
    <SettingsSection
      id={SECTION_ID}
      title="Detected tools"
      description="Tools auto-detected on this machine"
      icon={<Wrench className="h-4 w-4" />}
      action={
        <Button
          size="sm"
          variant="outline"
          onClick={() => void loadDetectedTools(true)}
          disabled={detectingTools}
        >
          <RefreshCw
            className={cn("mr-2 h-3.5 w-3.5", detectingTools && "animate-spin")}
          />
          Refresh
        </Button>
      }
    >
      {detectedTools.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {detectingTools ? "Scanning…" : "No tools detected."}
        </p>
      ) : (
        <div className="space-y-4">
          {(["ai", "dev", "shell", "emulator"] as const).map((cat) => {
            const items = grouped.get(cat);
            if (!items || items.length === 0) return null;
            const Icon = CATEGORY_ICON[cat];
            return (
              <div key={cat}>
                <div className="mb-2 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <Icon className="h-3.5 w-3.5" />
                  {CATEGORY_LABEL[cat]}
                  <span className="text-[10px] opacity-60">· {items.length}</span>
                </div>
                <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2 lg:grid-cols-3">
                  {items.map((t) => (
                    <li
                      key={t.id}
                      className="rounded-md border border-border bg-card/40 px-3 py-2"
                    >
                      <div className="text-sm font-medium text-foreground">
                        {t.display_name}
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {t.command}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </SettingsSection>
  );
}
