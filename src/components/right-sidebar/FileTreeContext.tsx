import { createContext, useContext } from "react";

export type EditState =
  | { kind: "create-file"; parent: string }
  | { kind: "create-folder"; parent: string }
  | { kind: "rename"; path: string }
  | null;

export interface FileTreeCtx {
  edit: EditState;
  startCreateFile: (parent: string) => void;
  startCreateFolder: (parent: string) => void;
  startRename: (path: string) => void;
  cancelEdit: () => void;
  commitEdit: (name: string) => Promise<void>;
  deleteEntry: (path: string, isDir: boolean) => Promise<void>;
}

export const FileTreeContext = createContext<FileTreeCtx | null>(null);

export function useFileTreeCtx(): FileTreeCtx {
  const ctx = useContext(FileTreeContext);
  if (!ctx) throw new Error("FileTreeContext missing");
  return ctx;
}
