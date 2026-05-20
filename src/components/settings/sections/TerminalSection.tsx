import { useMemo } from "react";
import { Terminal as TerminalIcon } from "lucide-react";

import { useStore } from "@/store";
import {
  NumberRange,
  Selector,
  SettingRow,
  SettingsSection,
  Toggle,
} from "../SettingsShell";

const SECTION_ID = "terminal";

export function TerminalSection() {
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const detectedTools = useStore((s) => s.detectedTools);

  const shellOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [
      { value: "", label: "System default ($SHELL)" },
    ];
    for (const t of detectedTools) {
      if (t.category !== "shell") continue;
      opts.push({ value: t.command, label: `${t.display_name} — ${t.command}` });
    }
    return opts;
  }, [detectedTools]);

  return (
    <SettingsSection
      id={SECTION_ID}
      title="Terminal"
      description="Shell, scrollback, and rendering"
      icon={<TerminalIcon className="h-4 w-4" />}
    >
      <SettingRow
        sectionId={SECTION_ID}
        title="Default shell"
        description="Shell used when launching new terminal panes"
        searchTerms="shell default zsh bash fish"
        control={
          <Selector
            value={settings.default_shell ?? ""}
            onChange={(v) =>
              void updateSettings({ default_shell: v === "" ? null : v })
            }
            options={shellOptions}
          />
        }
      />

      <SettingRow
        sectionId={SECTION_ID}
        title="Scrollback buffer"
        description="Lines of terminal history to keep"
        searchTerms="scrollback history buffer lines"
        control={
          <NumberRange
            value={settings.scrollback}
            onChange={(v) => void updateSettings({ scrollback: v })}
            min={1000}
            max={100000}
            step={1000}
            unit="lines"
          />
        }
      />

      <SettingRow
        sectionId={SECTION_ID}
        title="Cursor blink"
        searchTerms="cursor blink terminal"
        control={
          <Toggle
            value={settings.cursor_blink}
            onChange={(v) => void updateSettings({ cursor_blink: v })}
          />
        }
      />

      <SettingRow
        sectionId={SECTION_ID}
        title="WebGL renderer"
        description="Faster terminal redraw; disable if you see rendering glitches"
        searchTerms="webgl renderer gpu accelerated rendering"
        control={
          <Toggle
            value={settings.webgl_enabled}
            onChange={(v) => void updateSettings({ webgl_enabled: v })}
          />
        }
      />
    </SettingsSection>
  );
}
