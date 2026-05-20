import type { ParsedCombo, ShortcutBinding } from "./types";

export const defaultBindings: ShortcutBinding[] = [
  {
    id: "palette.command",
    label: "Command palette",
    defaultKeys: "Mod+P",
    scope: "global",
    category: "navigation",
  },
  {
    id: "palette.recentFiles",
    label: "Recent files palette",
    defaultKeys: "Mod+E",
    scope: "global",
    category: "navigation",
  },
  {
    id: "tab.new",
    label: "New tab",
    defaultKeys: "Mod+T",
    scope: "app",
    category: "tabs",
  },
  {
    id: "tab.close",
    label: "Close tab",
    defaultKeys: "Mod+W",
    scope: "app",
    category: "tabs",
  },
  {
    id: "tab.switchN",
    label: "Switch to tab 1–9",
    description: "Press the modifier with a digit 1–9 to jump to that tab.",
    defaultKeys: "Mod+1",
    scope: "app",
    category: "tabs",
  },
  {
    id: "pane.splitRight",
    label: "Split pane right",
    defaultKeys: "Mod+Shift+D",
    scope: "app",
    category: "panes",
  },
  {
    id: "pane.splitDown",
    label: "Split pane down",
    defaultKeys: "Mod+Shift+S",
    scope: "app",
    category: "panes",
  },
  {
    id: "pane.close",
    label: "Close pane",
    defaultKeys: "Mod+Shift+W",
    scope: "app",
    category: "panes",
  },
  {
    id: "pane.exitFullscreen",
    label: "Exit fullscreen",
    defaultKeys: "Escape",
    scope: "fullscreen",
    category: "panes",
  },
  {
    id: "file.open",
    label: "Open file",
    defaultKeys: "Mod+O",
    scope: "app",
    category: "editor",
  },
  {
    id: "file.save",
    label: "Save file",
    description:
      "CodeMirror's own keymap also handles this when the editor is focused.",
    defaultKeys: "Mod+S",
    scope: "editor",
    category: "editor",
  },
  {
    id: "terminal.search",
    label: "Find in terminal scrollback",
    defaultKeys: "Mod+F",
    scope: "terminal",
    category: "terminal",
  },
];

export const defaultBindingMap: Record<string, ShortcutBinding> =
  Object.fromEntries(defaultBindings.map((b) => [b.id, b]));

const IS_MAC =
  typeof navigator !== "undefined" &&
  /Mac|iPod|iPhone|iPad/.test(navigator.platform);

function canonicalKeyToken(key: string): string {
  if (key.length === 1) return key.toUpperCase();
  return key;
}

export function normalizeCombo(e: KeyboardEvent): string | null {
  if (!e.key) return null;
  const k = canonicalKeyToken(e.key);
  if (k === "Meta" || k === "Control" || k === "Alt" || k === "Shift") {
    return null;
  }
  const parts: string[] = [];
  if (IS_MAC ? e.metaKey : e.ctrlKey) parts.push("Mod");
  if (IS_MAC && e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  parts.push(k);
  return parts.join("+");
}

export function parseCombo(combo: string): ParsedCombo | null {
  const tokens = combo.split("+").map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) return null;
  const key = tokens.pop();
  if (!key) return null;
  let mod = false;
  let ctrl = false;
  let alt = false;
  let shift = false;
  for (const t of tokens) {
    if (t === "Mod") mod = true;
    else if (t === "Ctrl") ctrl = true;
    else if (t === "Alt") alt = true;
    else if (t === "Shift") shift = true;
    else return null;
  }
  return { mod, ctrl, alt, shift, key };
}

export function comboMatches(combo: string, e: KeyboardEvent): boolean {
  return normalizeCombo(e) === combo;
}

export function matchSwitchN(
  binding: ShortcutBinding,
  e: KeyboardEvent,
): number | null {
  if (binding.id !== "tab.switchN") return null;
  if (e.key < "1" || e.key > "9") return null;
  const parsed = parseCombo(binding.defaultKeys);
  if (!parsed) return null;
  if (parsed.mod !== (IS_MAC ? e.metaKey : e.ctrlKey)) return null;
  if (IS_MAC && parsed.ctrl !== e.ctrlKey) return null;
  if (parsed.alt !== e.altKey) return null;
  if (parsed.shift !== e.shiftKey) return null;
  return parseInt(e.key, 10);
}

const OVERLAPPING_SCOPES: ReadonlyArray<readonly [string, string]> = [
  ["global", "global"],
  ["global", "app"],
  ["global", "terminal"],
  ["global", "editor"],
  ["global", "fullscreen"],
  ["app", "app"],
  ["app", "terminal"],
  ["app", "editor"],
  ["app", "fullscreen"],
  ["terminal", "terminal"],
  ["editor", "editor"],
  ["fullscreen", "fullscreen"],
];

function scopesOverlap(a: string, b: string): boolean {
  return OVERLAPPING_SCOPES.some(
    ([x, y]) => (x === a && y === b) || (x === b && y === a),
  );
}

export interface ConflictGroup {
  combo: string;
  bindingIds: string[];
}

export function detectConflicts(
  effective: Record<string, string>,
): ConflictGroup[] {
  const byCombo = new Map<string, string[]>();
  for (const [id, keys] of Object.entries(effective)) {
    const arr = byCombo.get(keys) ?? [];
    arr.push(id);
    byCombo.set(keys, arr);
  }
  const conflicts: ConflictGroup[] = [];
  for (const [combo, ids] of byCombo.entries()) {
    if (ids.length < 2) continue;
    let conflict = false;
    outer: for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = defaultBindingMap[ids[i]]?.scope;
        const b = defaultBindingMap[ids[j]]?.scope;
        if (a && b && scopesOverlap(a, b)) {
          conflict = true;
          break outer;
        }
      }
    }
    if (conflict) conflicts.push({ combo, bindingIds: ids });
  }
  return conflicts;
}

export function effectiveKeys(
  id: string,
  overrides: Record<string, string>,
): string {
  return overrides[id] ?? defaultBindingMap[id]?.defaultKeys ?? "";
}

export function effectiveBindings(
  overrides: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const b of defaultBindings) out[b.id] = overrides[b.id] ?? b.defaultKeys;
  return out;
}
