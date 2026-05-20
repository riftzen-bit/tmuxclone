export type ShortcutScope =
  | "global"
  | "app"
  | "terminal"
  | "editor"
  | "fullscreen";

export type ShortcutCategory =
  | "navigation"
  | "tabs"
  | "panes"
  | "editor"
  | "terminal";

export interface ShortcutBinding {
  id: string;
  label: string;
  description?: string;
  defaultKeys: string;
  scope: ShortcutScope;
  category: ShortcutCategory;
}

export interface ParsedCombo {
  mod: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

export type ShortcutHandler = (event: KeyboardEvent) => void;
