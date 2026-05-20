import { useEffect, useRef } from "react";

import {
  subscribeShortcut,
  subscribeShortcutWithData,
} from "@/lib/shortcuts/bus";

/**
 * Subscribe to a shortcut by id. The handler ref is kept stable across
 * renders so consumers don't re-subscribe on every render.
 */
export function useShortcut(
  id: string,
  handler: (event: KeyboardEvent) => void,
): void {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  }, [handler]);
  useEffect(() => {
    return subscribeShortcut(id, (e) => ref.current(e));
  }, [id]);
}

/**
 * Variant that receives the dispatcher's optional numeric payload
 * (currently only `tab.switchN` uses it to pass the parsed digit).
 */
export function useShortcutWithData(
  id: string,
  handler: (event: KeyboardEvent, data?: number) => void,
): void {
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  }, [handler]);
  useEffect(() => {
    return subscribeShortcutWithData(id, (e, d) => ref.current(e, d));
  }, [id]);
}
