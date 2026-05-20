import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type {
  AILaunchPlan,
  AIRole,
  AppSettings,
  ChangedFile,
  DetectedTool,
  DiffResult,
  FileEntry,
  FsChangePayload,
  GitStatus,
  NewProjectInput,
  Preset,
  Project,
  PtyErrorPayload,
  PtyExitPayload,
  PtyOutputPayload,
  ReadFileResult,
  SearchHit,
  SearchOpts,
  SpawnPtyRequest,
  TabRecord,
  WorkspaceExport,
} from "@/types/ipc";
import {
  EVT_FS_CHANGE,
  EVT_PTY_ERROR,
  EVT_PTY_EXIT,
  EVT_PTY_OUTPUT,
} from "@/types/ipc";

// ---------- PTY ----------

export const spawnPty = (req: SpawnPtyRequest) =>
  invoke<string>("spawn_pty", { req });

export const writePty = (id: string, data: string) =>
  invoke<void>("write_pty", { id, data });

export const resizePty = (id: string, cols: number, rows: number) =>
  invoke<void>("resize_pty", { id, cols, rows });

export const killPty = (id: string) => invoke<void>("kill_pty", { id });

// ---------- Projects ----------

export const listProjects = () => invoke<Project[]>("list_projects");
export const createProject = (input: NewProjectInput) =>
  invoke<Project>("create_project", { input });
export const updateProject = (project: Project) =>
  invoke<Project>("update_project", { project });
export const deleteProject = (id: string) =>
  invoke<void>("delete_project", { id });

// ---------- Tabs ----------

export const listTabs = (projectId: string) =>
  invoke<TabRecord[]>("list_tabs", { projectId });
export const saveTab = (tab: TabRecord) =>
  invoke<TabRecord>("save_tab", { tab });
export const deleteTab = (id: string) =>
  invoke<void>("delete_tab", { id });

// ---------- Presets ----------

export const listPresets = (projectId: string | null) =>
  invoke<Preset[]>("list_presets", { projectId });

// ---------- Settings ----------

export const loadSettings = () => invoke<AppSettings>("load_settings");
export const saveSettings = (settings: AppSettings) =>
  invoke<void>("save_settings", { settings });

// ---------- Tool detection ----------

export const detectTools = () => invoke<DetectedTool[]>("detect_tools");
export const openExternalTerminal = (toolId: string, cwd: string) =>
  invoke<void>("open_external_terminal", { toolId, cwd });

// ---------- AI roles ----------

export const listAIRoles = () => invoke<AIRole[]>("list_ai_roles");
export const resolveAIRoleLaunch = (roleId: string, cliId: string) =>
  invoke<AILaunchPlan>("resolve_ai_role_launch", { roleId, cliId });

// ---------- Git ----------

export const gitStatus = (path: string) =>
  invoke<GitStatus>("git_status", { path });

// ---------- Workspace ----------

export const exportWorkspace = () =>
  invoke<WorkspaceExport>("export_workspace");
export const importWorkspace = (data: WorkspaceExport) =>
  invoke<void>("import_workspace", { data });

// ---------- App state KV ----------

export const getAppState = (key: string) =>
  invoke<string | null>("get_app_state", { key });
export const setAppState = (key: string, value: string) =>
  invoke<void>("set_app_state", { key, value });

// ---------- PTY event listeners ----------

export const onPtyOutput = (
  cb: (p: PtyOutputPayload) => void,
): Promise<UnlistenFn> =>
  listen<PtyOutputPayload>(EVT_PTY_OUTPUT, (e) => cb(e.payload));

export const onPtyExit = (
  cb: (p: PtyExitPayload) => void,
): Promise<UnlistenFn> =>
  listen<PtyExitPayload>(EVT_PTY_EXIT, (e) => cb(e.payload));

export const onPtyError = (
  cb: (p: PtyErrorPayload) => void,
): Promise<UnlistenFn> =>
  listen<PtyErrorPayload>(EVT_PTY_ERROR, (e) => cb(e.payload));

// ---------- Filesystem ----------

export const listDir = (path: string) =>
  invoke<FileEntry[]>("list_dir", { path });

export const readTextFile = (path: string, maxBytes?: number) =>
  invoke<ReadFileResult>("read_text_file", { path, maxBytes });

export const writeTextFile = (path: string, content: string) =>
  invoke<void>("write_text_file", { path, content });

export const searchInFiles = (
  root: string,
  query: string,
  opts?: SearchOpts,
) => invoke<SearchHit[]>("search_in_files", { root, query, opts });

export const watchDirectory = (path: string) =>
  invoke<string>("watch_directory", { path });

export const unwatchDirectory = (id: string) =>
  invoke<void>("unwatch_directory", { id });

export const gitChangedFiles = (path: string) =>
  invoke<ChangedFile[]>("git_changed_files", { path });

export const gitFileDiff = (projectPath: string, filePath: string) =>
  invoke<DiffResult>("git_file_diff", { projectPath, filePath });

export const createFile = (path: string) =>
  invoke<void>("create_file", { path });

export const createDir = (path: string) =>
  invoke<void>("create_dir", { path });

export const deletePath = (path: string) =>
  invoke<void>("delete_path", { path });

export const renamePath = (from: string, to: string) =>
  invoke<void>("rename_path", { from, to });

export const onFsChange = (
  cb: (p: FsChangePayload) => void,
): Promise<UnlistenFn> =>
  listen<FsChangePayload>(EVT_FS_CHANGE, (e) => cb(e.payload));
