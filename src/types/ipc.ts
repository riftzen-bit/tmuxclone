// Mirror of types in src-tauri/src/commands.rs.
// Hand-kept for MVP; replace with ts-rs codegen in Phase 2.

export interface Project {
  id: string;
  name: string;
  path: string;
  color: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface NewProjectInput {
  name: string;
  path: string;
  color: string | null;
}

export interface TabRecord {
  id: string;
  project_id: string;
  title: string;
  cwd: string;
  command: string | null;
  args: string[];
  sort_order: number;
  created_at: string;
  layout_json: string;
}

export type PaneKind = "terminal" | "editor" | "diff" | "browser" | "ai_chat";

export type LayoutNode =
  | {
      type: "leaf";
      paneId: string;
      kind: PaneKind;
      cwd: string;
      command: string | null;
      args: string[];
      filePath?: string | null;
      projectPath?: string | null;
      url?: string | null;
      title?: string | null;
      conversationId?: string | null;
    }
  | {
      type: "split";
      direction: "row" | "column";
      sizes: number[];
      children: LayoutNode[];
    };

export interface Bookmark {
  id: number;
  project_id: string;
  title: string;
  url: string;
  sort_order: number;
  created_at: string;
}

export interface HistoryEntry {
  id: number;
  project_id: string;
  url: string;
  title: string | null;
  visit_count: number;
  last_visited_at: string;
}

export interface BrowserNavPayload {
  label: string;
  url: string;
}

export interface DiffLine {
  origin: " " | "+" | "-";
  content: string;
}

export interface DiffHunk {
  old_start: number;
  old_lines: number;
  new_start: number;
  new_lines: number;
  header: string;
  lines: DiffLine[];
}

export interface DiffResult {
  hunks: DiffHunk[];
  is_binary: boolean;
  too_large: boolean;
  old_content: string;
  new_content: string;
}

export interface GitStatus {
  branch: string | null;
  /** `null` when there is no tracked upstream — distinct from `0` (in sync). */
  ahead: number | null;
  /** `null` when there is no tracked upstream — distinct from `0` (in sync). */
  behind: number | null;
  dirty_count: number;
  staged_count: number;
  is_repo: boolean;
}

export interface WorkspaceExport {
  version: number;
  projects: Project[];
  tabs: TabRecord[];
  presets: Preset[];
  settings: AppSettings;
}

export interface Preset {
  id: string;
  project_id: string | null;
  name: string;
  command: string;
  args: string[];
  icon: string | null;
  builtin: boolean;
  sort_order: number;
}

export interface AppSettings {
  theme: "dark" | "light" | "system";
  font_size: number;
  font_family: string;
  default_shell: string | null;
  scrollback: number;
  cursor_blink: boolean;
  webgl_enabled: boolean;
  editor_font_size: number;
  editor_tab_size: number;
  editor_word_wrap: boolean;
  editor_line_numbers: boolean;
  editor_auto_save: boolean;
}

// ---------- File system ----------

export interface FileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  mtime: number | null;
}

export interface ReadFileResult {
  content: string;
  truncated: boolean;
  is_binary: boolean;
}

export interface SearchOpts {
  case_sensitive?: boolean;
  regex?: boolean;
  whole_word?: boolean;
}

export interface SearchHit {
  path: string;
  line_no: number;
  line_text: string;
  col_start: number;
  col_end: number;
}

export interface FsChangePayload {
  kind: "create" | "modify" | "remove";
  path: string;
  watcher_id: string;
}

export interface ChangedFile {
  path: string;
  status:
    | "modified"
    | "added"
    | "deleted"
    | "untracked"
    | "renamed"
    | "typechange"
    | "staged-added"
    | "staged-modified"
    | "staged-deleted"
    | "staged-renamed"
    | "unknown";
}

export const EVT_FS_CHANGE = "fs://change";

export interface DetectedTool {
  id: string;
  display_name: string;
  category: "ai" | "dev" | "shell" | "emulator";
  command: string;
  default_args: string[];
  icon: string | null;
  launch_mode: "in_app" | "external";
  external_args_template: string[];
}

export interface SpawnPtyRequest {
  cwd: string;
  command: string | null;
  args: string[];
  env: [string, string][];
  cols: number;
  rows: number;
  pane_id?: string | null;
}

export interface PtyOutputPayload {
  id: string;
  pane_id: string | null;
  data: string;
}

export interface PtyExitPayload {
  id: string;
  pane_id: string | null;
  exit_code: number | null;
}

export interface PtyErrorPayload {
  id: string;
  pane_id: string | null;
  message: string;
}

export const EVT_PTY_OUTPUT = "pty://output";
export const EVT_PTY_EXIT = "pty://exit";
export const EVT_PTY_ERROR = "pty://error";

// ---------- AI roles ----------

export interface AIRole {
  id: string;
  name: string;
  description: string;
  system_prompt: string;
  allowed_clis: string[];
  is_builtin: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface AILaunchPlan {
  command: string;
  args: string[];
}

// ---------- AI Chat ----------

export type AIProviderKind = "claude" | "ollama" | "openai_compat";

export interface AIProviderConfig {
  id: string;
  kind: AIProviderKind;
  label: string;
  base_url?: string | null;
  api_key?: string | null;
  default_model: string;
}

export type AIContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | {
      type: "tool_result";
      tool_use_id: string;
      content: string;
      is_error?: boolean;
    };

export interface AIConversation {
  id: string;
  project_id: string | null;
  title: string;
  provider_id: string;
  model: string;
  system_prompt: string | null;
  role_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AIMessage {
  id: number;
  conversation_id: string;
  role: "user" | "assistant" | "tool" | "system";
  content: AIContentBlock[];
  tokens_in: number | null;
  tokens_out: number | null;
  created_at: string;
}

export interface NewAIConversation {
  project_id: string | null;
  title?: string | null;
  provider_id: string;
  model: string;
  system_prompt?: string | null;
  role_id?: string | null;
}

export interface McpServerConfig {
  id: string;
  label: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  enabled: boolean;
}

export interface McpTool {
  name: string;
  description: string;
  input_schema: unknown;
}

export type AIStreamChunk =
  | { kind: "delta"; text: string }
  | { kind: "tool_use"; id: string; name: string; input: unknown }
  | {
      kind: "tool_result";
      tool_use_id: string;
      content: string;
      is_error: boolean;
    }
  | { kind: "done" }
  | { kind: "error"; message: string };

export type AIStreamEvent = { stream_id: string } & AIStreamChunk;

export const EVT_AI_STREAM = "ai://stream";
