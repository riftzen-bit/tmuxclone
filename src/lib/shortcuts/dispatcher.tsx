import { useEffect } from "react";

import { useStore, parseLayout, findLeaves } from "@/store";
import { emitShortcut } from "./bus";
import {
  defaultBindings,
  defaultBindingMap,
  matchSwitchN,
  normalizeCombo,
} from "./registry";
import type { ShortcutScope } from "./types";

function isInputLike(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.closest(".cm-content")) return true;
  return false;
}

function activeLeafKind(): "terminal" | "editor" | "diff" | null {
  const s = useStore.getState();
  const projectId = s.activeProjectId;
  if (!projectId) return null;
  const tabId = s.activeTabIdByProject[projectId];
  if (!tabId) return null;
  const tab = s.tabsById[tabId];
  if (!tab) return null;
  const layout = parseLayout(tab);
  const paneId = s.activePaneIdByTab[tabId] ?? findLeaves(layout)[0]?.paneId;
  if (!paneId) return null;
  const leaf = findLeaves(layout).find((l) => l.paneId === paneId);
  return ((leaf as { kind?: "terminal" | "editor" | "diff" })?.kind ??
    "terminal") as "terminal" | "editor" | "diff";
}

function fullscreenActive(): boolean {
  const s = useStore.getState();
  const projectId = s.activeProjectId;
  if (!projectId) return false;
  const tabId = s.activeTabIdByProject[projectId];
  if (!tabId) return false;
  return (s.fullscreenPaneIdByTab[tabId] ?? null) !== null;
}

function scopeAllows(scope: ShortcutScope, e: KeyboardEvent): boolean {
  if (scope === "global") return true;
  if (isInputLike(e.target)) return false;
  if (scope === "app") return true;
  if (scope === "fullscreen") return fullscreenActive();
  const kind = activeLeafKind();
  if (scope === "terminal") return kind === "terminal";
  if (scope === "editor") return kind === "editor" || kind === "diff";
  return false;
}

/**
 * Mount once at the App root. Owns the single global keydown listener
 * that walks the effective bindings and emits via the shortcut bus.
 */
export function ShortcutDispatcher() {
  const bindings = useStore((s) => s.shortcutBindings);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const switchBinding = defaultBindingMap["tab.switchN"];
      if (switchBinding && scopeAllows(switchBinding.scope, e)) {
        const digit = matchSwitchN(
          {
            ...switchBinding,
            defaultKeys:
              bindings["tab.switchN"] ?? switchBinding.defaultKeys,
          },
          e,
        );
        if (digit !== null) {
          e.preventDefault();
          e.stopPropagation();
          emitShortcut("tab.switchN", e, digit);
          return;
        }
      }

      const combo = normalizeCombo(e);
      if (!combo) return;
      for (const b of defaultBindings) {
        if (b.id === "tab.switchN") continue;
        const keys = bindings[b.id] ?? b.defaultKeys;
        if (keys !== combo) continue;
        if (!scopeAllows(b.scope, e)) continue;
        e.preventDefault();
        e.stopPropagation();
        emitShortcut(b.id, e);
        return;
      }
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [bindings]);

  return null;
}
