import { Info, Terminal } from "lucide-react";

import { SettingsSection } from "../SettingsShell";

const SECTION_ID = "about";

export function AboutSection() {
  return (
    <SettingsSection
      id={SECTION_ID}
      title="About"
      description="Build info and credits"
      icon={<Info className="h-4 w-4" />}
    >
      <div className="flex items-start gap-4 rounded-lg border border-border/40 bg-card/20 p-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Terminal className="h-6 w-6" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="text-sm font-semibold text-foreground">tmuxclone</div>
          <div className="text-xs text-muted-foreground">
            Terminal multiplexer + custom IDE · v0.1.0
          </div>
          <div className="pt-2 text-[11px] text-muted-foreground">
            Built with Tauri 2, React 19, Vite, and CodeMirror 6.
          </div>
        </div>
      </div>
    </SettingsSection>
  );
}
