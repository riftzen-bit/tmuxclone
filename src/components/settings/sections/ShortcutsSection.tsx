import { useMemo, useState } from "react";
import { Keyboard, RotateCcw, AlertTriangle } from "lucide-react";

import { SettingsSection, SettingRow } from "../SettingsShell";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useStore } from "@/store";
import {
  defaultBindings,
  defaultBindingMap,
  detectConflicts,
} from "@/lib/shortcuts/registry";
import type { ShortcutCategory } from "@/lib/shortcuts/types";
import { useShortcutRecorder } from "@/hooks/useShortcutRecorder";

const SECTION_ID = "shortcuts";

const CATEGORY_ORDER: ShortcutCategory[] = [
  "navigation",
  "tabs",
  "panes",
  "editor",
  "terminal",
];

const CATEGORY_LABEL: Record<ShortcutCategory, string> = {
  navigation: "Navigation",
  tabs: "Tabs",
  panes: "Panes",
  editor: "Editor",
  terminal: "Terminal",
};

function displayCombo(combo: string): string {
  return combo
    .split("+")
    .map((tok) => {
      if (tok === "Mod") return "⌘ / Ctrl";
      if (tok === "Ctrl") return "Ctrl";
      if (tok === "Alt") return "Alt";
      if (tok === "Shift") return "Shift";
      if (tok === " " || tok === "Space") return "Space";
      return tok;
    })
    .join(" + ");
}

export function ShortcutsSection() {
  const bindings = useStore((s) => s.shortcutBindings);
  const setBinding = useStore((s) => s.setShortcutBinding);
  const resetBinding = useStore((s) => s.resetShortcutBinding);
  const resetAll = useStore((s) => s.resetAllShortcutBindings);

  const [rebindId, setRebindId] = useState<string | null>(null);
  const [pendingConflict, setPendingConflict] = useState<{
    id: string;
    keys: string;
    conflictingLabel: string;
  } | null>(null);

  const conflicts = useMemo(() => detectConflicts(bindings), [bindings]);
  const conflictByCombo = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const c of conflicts) m.set(c.combo, c.bindingIds);
    return m;
  }, [conflicts]);

  const byCategory = useMemo(() => {
    const groups: Record<ShortcutCategory, typeof defaultBindings> = {
      navigation: [],
      tabs: [],
      panes: [],
      editor: [],
      terminal: [],
    };
    for (const b of defaultBindings) groups[b.category].push(b);
    return groups;
  }, []);

  const recorder = useShortcutRecorder();

  function openRebind(id: string) {
    setRebindId(id);
    recorder.start();
  }

  async function commitRebind() {
    const captured = recorder.commit();
    if (!rebindId || !captured) {
      setRebindId(null);
      return;
    }
    const next = { ...bindings, [rebindId]: captured };
    const newConflicts = detectConflicts(next);
    const overlap = newConflicts.find(
      (c) => c.bindingIds.includes(rebindId) && c.bindingIds.length > 1,
    );
    if (overlap) {
      const other = overlap.bindingIds.find((x) => x !== rebindId);
      const otherLabel = other
        ? defaultBindingMap[other]?.label ?? other
        : "another binding";
      setPendingConflict({
        id: rebindId,
        keys: captured,
        conflictingLabel: otherLabel,
      });
      setRebindId(null);
      return;
    }
    await setBinding(rebindId, captured);
    setRebindId(null);
  }

  function cancelRebind() {
    recorder.cancel();
    setRebindId(null);
  }

  async function confirmConflictOverride() {
    if (!pendingConflict) return;
    await setBinding(pendingConflict.id, pendingConflict.keys);
    setPendingConflict(null);
  }

  return (
    <SettingsSection
      id={SECTION_ID}
      title="Keyboard shortcuts"
      description="Rebind any shortcut. Bindings persist across restarts."
      icon={<Keyboard className="h-4 w-4" />}
      action={
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-xs"
          onClick={() => void resetAll()}
        >
          <RotateCcw className="mr-1 h-3 w-3" />
          Reset all
        </Button>
      }
    >
      {conflicts.length > 0 && (
        <div className="mb-3 flex items-start gap-2 rounded-md border border-amber-400/40 bg-amber-400/10 p-2 text-xs">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
          <div>
            <div className="font-medium text-amber-700 dark:text-amber-300">
              Conflicting bindings
            </div>
            <ul className="mt-0.5 space-y-0.5 text-amber-700/80 dark:text-amber-300/80">
              {conflicts.map((c) => (
                <li key={c.combo}>
                  <kbd className="rounded border px-1 py-0.5 text-[10px] font-mono">
                    {displayCombo(c.combo)}
                  </kbd>{" "}
                  →{" "}
                  {c.bindingIds
                    .map((id) => defaultBindingMap[id]?.label ?? id)
                    .join(", ")}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {CATEGORY_ORDER.map((cat) => {
        const items = byCategory[cat];
        if (items.length === 0) return null;
        return (
          <div key={cat} className="mb-4">
            <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
              {CATEGORY_LABEL[cat]}
            </h3>
            {items.map((b) => {
              const keys = bindings[b.id] ?? b.defaultKeys;
              const isCustom = keys !== b.defaultKeys;
              const isConflict = (conflictByCombo.get(keys) ?? []).length > 1;
              return (
                <SettingRow
                  key={b.id}
                  sectionId={SECTION_ID}
                  title={b.label}
                  description={b.description}
                  searchTerms={`${b.id} ${keys}`}
                  control={
                    <div className="flex items-center gap-1">
                      <kbd
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                          isConflict
                            ? "border-amber-400/60 bg-amber-400/10 text-amber-700 dark:text-amber-300"
                            : "border-border bg-muted text-muted-foreground"
                        }`}
                      >
                        {displayCombo(keys)}
                      </kbd>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-[11px]"
                        onClick={() => openRebind(b.id)}
                      >
                        Rebind
                      </Button>
                      {isCustom && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-[11px]"
                          onClick={() => void resetBinding(b.id)}
                          title="Reset to default"
                        >
                          <RotateCcw className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  }
                />
              );
            })}
          </div>
        );
      })}

      <Dialog open={rebindId !== null} onOpenChange={(v) => !v && cancelRebind()}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              Rebind: {rebindId ? defaultBindingMap[rebindId]?.label : ""}
            </DialogTitle>
            <DialogDescription>
              Press the keystroke combination you want to use.
            </DialogDescription>
          </DialogHeader>
          <div className="my-4 flex h-16 items-center justify-center rounded-md border border-dashed bg-muted/30">
            {recorder.current ? (
              <kbd className="rounded border bg-background px-2 py-1 font-mono text-sm">
                {displayCombo(recorder.current)}
              </kbd>
            ) : (
              <span className="text-xs text-muted-foreground">
                Waiting for keystroke…
              </span>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={cancelRebind}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!recorder.current}
              onClick={() => void commitRebind()}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={pendingConflict !== null}
        onOpenChange={(v) => !v && setPendingConflict(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Conflict with existing binding</DialogTitle>
            <DialogDescription>
              {pendingConflict && (
                <>
                  <kbd className="rounded border px-1 py-0.5 font-mono text-[11px]">
                    {displayCombo(pendingConflict.keys)}
                  </kbd>{" "}
                  is already used by{" "}
                  <strong>{pendingConflict.conflictingLabel}</strong>. Keeping
                  both will fire only the first match.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPendingConflict(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => void confirmConflictOverride()}
            >
              Save anyway
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
