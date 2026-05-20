import { Code2 } from "lucide-react";

import { useStore } from "@/store";
import {
  NumberRange,
  Selector,
  SettingRow,
  SettingsSection,
  Toggle,
} from "../SettingsShell";

const SECTION_ID = "editor";

export function EditorSection() {
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);

  return (
    <SettingsSection
      id={SECTION_ID}
      title="Editor"
      description="Code editor preferences"
      icon={<Code2 className="h-4 w-4" />}
    >
      <SettingRow
        sectionId={SECTION_ID}
        title="Font size"
        searchTerms="editor font size"
        control={
          <NumberRange
            value={settings.editor_font_size}
            onChange={(v) => void updateSettings({ editor_font_size: v })}
            min={10}
            max={24}
            unit="px"
          />
        }
      />

      <SettingRow
        sectionId={SECTION_ID}
        title="Tab size"
        description="Number of spaces inserted per tab"
        searchTerms="editor tab size indent indentation spaces"
        control={
          <Selector
            value={String(settings.editor_tab_size) as "2" | "4" | "8"}
            onChange={(v) =>
              void updateSettings({ editor_tab_size: parseInt(v, 10) })
            }
            options={[
              { value: "2", label: "2 spaces" },
              { value: "4", label: "4 spaces" },
              { value: "8", label: "8 spaces" },
            ]}
          />
        }
      />

      <SettingRow
        sectionId={SECTION_ID}
        title="Word wrap"
        description="Wrap long lines to the editor viewport"
        searchTerms="editor word wrap line"
        control={
          <Toggle
            value={settings.editor_word_wrap}
            onChange={(v) => void updateSettings({ editor_word_wrap: v })}
          />
        }
      />

      <SettingRow
        sectionId={SECTION_ID}
        title="Line numbers"
        searchTerms="editor line numbers gutter"
        control={
          <Toggle
            value={settings.editor_line_numbers}
            onChange={(v) => void updateSettings({ editor_line_numbers: v })}
          />
        }
      />

      <SettingRow
        sectionId={SECTION_ID}
        title="Auto save"
        description="Save the file automatically when focus leaves the editor"
        searchTerms="editor auto save autosave"
        control={
          <Toggle
            value={settings.editor_auto_save}
            onChange={(v) => void updateSettings({ editor_auto_save: v })}
          />
        }
      />
    </SettingsSection>
  );
}
