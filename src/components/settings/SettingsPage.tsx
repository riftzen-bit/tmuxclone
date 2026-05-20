import { Settings as SettingsIcon } from "lucide-react";

import {
  SettingsNav,
  SettingsProvider,
  SettingsSearch,
} from "./SettingsShell";
import { AppearanceSection } from "./sections/AppearanceSection";
import { TerminalSection } from "./sections/TerminalSection";
import { EditorSection } from "./sections/EditorSection";
import { ToolsSection } from "./sections/ToolsSection";
import { AISection } from "./sections/AISection";
import { ShortcutsSection } from "./sections/ShortcutsSection";
import { WorkspaceSection } from "./sections/WorkspaceSection";
import { AboutSection } from "./sections/AboutSection";

export function SettingsPage() {
  return (
    <SettingsProvider>
      <div className="flex h-full w-full flex-col bg-background">
        <header className="sticky top-0 z-10 flex shrink-0 items-center gap-4 border-b border-border bg-background/95 px-8 py-4 backdrop-blur">
          <div className="flex items-center gap-2 text-foreground">
            <SettingsIcon className="h-5 w-5" />
            <h1 className="text-base font-semibold">Settings</h1>
          </div>
          <div className="ml-auto">
            <SettingsSearch />
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-[200px_1fr] overflow-hidden">
          <aside className="overflow-y-auto border-r border-border bg-sidebar/30 px-2">
            <SettingsNav />
          </aside>

          <main className="overflow-y-auto">
            <AppearanceSection />
            <TerminalSection />
            <EditorSection />
            <ToolsSection />
            <AISection />
            <ShortcutsSection />
            <WorkspaceSection />
            <AboutSection />
          </main>
        </div>
      </div>
    </SettingsProvider>
  );
}
