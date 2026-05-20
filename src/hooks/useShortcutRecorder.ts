import { useCallback, useEffect, useRef, useState } from "react";

import { normalizeCombo } from "@/lib/shortcuts/registry";

interface RecorderState {
  recording: boolean;
  current: string | null;
  start: () => void;
  cancel: () => void;
  commit: () => string | null;
}

/**
 * Drives a "press the desired keystroke" capture UI. Ignores
 * modifier-only events; commits as soon as the first non-modifier
 * key is pressed (with whatever modifiers are held at that moment).
 */
export function useShortcutRecorder(): RecorderState {
  const [recording, setRecording] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const currentRef = useRef<string | null>(null);

  const stop = useCallback(() => setRecording(false), []);

  useEffect(() => {
    if (!recording) return;
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const combo = normalizeCombo(e);
      if (!combo) return;
      currentRef.current = combo;
      setCurrent(combo);
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [recording]);

  return {
    recording,
    current,
    start: () => {
      currentRef.current = null;
      setCurrent(null);
      setRecording(true);
    },
    cancel: () => {
      currentRef.current = null;
      setCurrent(null);
      stop();
    },
    commit: () => {
      stop();
      return currentRef.current;
    },
  };
}
