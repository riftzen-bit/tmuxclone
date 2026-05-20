import { useState } from "react";
import { Download, Upload, FolderArchive } from "lucide-react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { z } from "zod";

import { useStore } from "@/store";
import * as api from "@/lib/tauri";
import { Button } from "@/components/ui/button";
import type { WorkspaceExport } from "@/types/ipc";
import { SettingRow, SettingsSection } from "../SettingsShell";

const SECTION_ID = "workspace";

// Runtime validation for user-supplied workspace JSON before it reaches the
// backend — JSON.parse alone gives no guarantee the shape is correct.
const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  color: z.string().nullable(),
  sort_order: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
});

const tabSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  title: z.string(),
  cwd: z.string(),
  command: z.string().nullable(),
  args: z.array(z.string()),
  sort_order: z.number(),
  created_at: z.string(),
  layout_json: z.string(),
});

const presetSchema = z.object({
  id: z.string(),
  project_id: z.string().nullable(),
  name: z.string(),
  command: z.string(),
  args: z.array(z.string()),
  icon: z.string().nullable(),
  builtin: z.boolean(),
  sort_order: z.number(),
});

const appSettingsSchema = z.object({
  theme: z.enum(["dark", "light", "system"]),
  font_size: z.number(),
  font_family: z.string(),
  default_shell: z.string().nullable(),
  scrollback: z.number(),
  cursor_blink: z.boolean(),
  webgl_enabled: z.boolean(),
  editor_font_size: z.number(),
  editor_tab_size: z.number(),
  editor_word_wrap: z.boolean(),
  editor_line_numbers: z.boolean(),
  editor_auto_save: z.boolean(),
});

const workspaceExportSchema = z.object({
  version: z.number(),
  projects: z.array(projectSchema),
  tabs: z.array(tabSchema),
  presets: z.array(presetSchema),
  settings: appSettingsSchema,
}) satisfies z.ZodType<WorkspaceExport>;

async function exportWorkspaceFlow() {
  try {
    const data = await api.exportWorkspace();
    const path = await saveDialog({
      defaultPath: "tmuxclone-workspace.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!path) return;
    await writeTextFile(path as string, JSON.stringify(data, null, 2));
  } catch (e) {
    console.error("export failed", e);
  }
}

async function importWorkspaceFlow(
  reload: () => Promise<void>,
  onError: (message: string) => void,
) {
  try {
    const selected = await openDialog({
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!selected) return;
    const text = await readTextFile(selected as string);
    const parsed = workspaceExportSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      onError(
        "Invalid workspace file: " + parsed.error.issues[0]?.message,
      );
      return;
    }
    await api.importWorkspace(parsed.data);
    await reload();
  } catch (e) {
    onError("Import failed: " + String(e));
  }
}

export function WorkspaceSection() {
  const loadProjects = useStore((s) => s.loadProjects);
  const [importError, setImportError] = useState<string | null>(null);

  return (
    <SettingsSection
      id={SECTION_ID}
      title="Workspace"
      description="Backup and restore projects, tabs, presets, and settings"
      icon={<FolderArchive className="h-4 w-4" />}
    >
      <SettingRow
        sectionId={SECTION_ID}
        title="Export workspace"
        description="Save projects, tabs, presets, and settings to a JSON file"
        searchTerms="export backup workspace json"
        control={
          <Button
            size="sm"
            variant="outline"
            onClick={() => void exportWorkspaceFlow()}
          >
            <Download className="mr-2 h-3.5 w-3.5" />
            Export JSON
          </Button>
        }
      />
      <SettingRow
        sectionId={SECTION_ID}
        title="Import workspace"
        description="Load a previously exported JSON workspace (merges by id, overwrites duplicates)"
        searchTerms="import restore workspace json"
        control={
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setImportError(null);
              void importWorkspaceFlow(loadProjects, setImportError);
            }}
          >
            <Upload className="mr-2 h-3.5 w-3.5" />
            Import JSON
          </Button>
        }
      />
      {importError && (
        <p className="px-1 text-xs text-destructive">{importError}</p>
      )}
    </SettingsSection>
  );
}
