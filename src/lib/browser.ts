import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type {
  Bookmark,
  BrowserNavPayload,
  HistoryEntry,
} from "@/types/ipc";

export interface SpawnArgs {
  label: string;
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BoundsArgs {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const browserApi = {
  spawn: (args: SpawnArgs): Promise<void> =>
    invoke("browser_spawn", { ...args }),
  setBounds: (args: BoundsArgs): Promise<void> =>
    invoke("browser_set_bounds", { ...args }),
  navigate: (label: string, url: string): Promise<void> =>
    invoke("browser_navigate", { label, url }),
  reload: (label: string): Promise<void> => invoke("browser_reload", { label }),
  goBack: (label: string): Promise<void> =>
    invoke("browser_go_back", { label }),
  goForward: (label: string): Promise<void> =>
    invoke("browser_go_forward", { label }),
  close: (label: string): Promise<void> => invoke("browser_close", { label }),
  setVisible: (label: string, visible: boolean): Promise<void> =>
    invoke("browser_set_visible", { label, visible }),
  openDevtools: (label: string): Promise<void> =>
    invoke("browser_open_devtools", { label }),
  closeDevtools: (label: string): Promise<void> =>
    invoke("browser_close_devtools", { label }),
  findInPage: (label: string, query: string): Promise<void> =>
    invoke("browser_find_in_page", { label, query }),
  // Open a URL in a separate top-level OS window. Used for sites that refuse
  // iframe embedding (X-Frame-Options), e.g. google.com.
  openWindow: (url: string): Promise<void> =>
    invoke("browser_open_window", { url }),

  listBookmarks: (projectId: string): Promise<Bookmark[]> =>
    invoke("browser_list_bookmarks", { projectId }),
  createBookmark: (input: {
    project_id: string;
    title: string;
    url: string;
  }): Promise<Bookmark> => invoke("browser_create_bookmark", { input }),
  deleteBookmark: (id: number): Promise<void> =>
    invoke("browser_delete_bookmark", { id }),

  listHistory: (projectId: string, limit?: number): Promise<HistoryEntry[]> =>
    invoke("browser_list_history", { projectId, limit: limit ?? null }),
  recordVisit: (
    projectId: string,
    url: string,
    title?: string,
  ): Promise<void> =>
    invoke("browser_record_visit", {
      projectId,
      url,
      title: title ?? null,
    }),
  clearHistory: (projectId: string): Promise<void> =>
    invoke("browser_clear_history", { projectId }),
};

export function onBrowserNav(
  handler: (payload: BrowserNavPayload) => void,
): Promise<UnlistenFn> {
  return listen<BrowserNavPayload>("browser:nav", (event) =>
    handler(event.payload),
  );
}
