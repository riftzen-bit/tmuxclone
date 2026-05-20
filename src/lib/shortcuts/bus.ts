import type { ShortcutHandler } from "./types";

interface ShortcutDetail {
  event: KeyboardEvent;
  data?: number;
}

const target = new EventTarget();

function channel(id: string): string {
  return `shortcut:${id}`;
}

export function emitShortcut(
  id: string,
  event: KeyboardEvent,
  data?: number,
): void {
  target.dispatchEvent(
    new CustomEvent<ShortcutDetail>(channel(id), {
      detail: { event, data },
    }),
  );
}

export function subscribeShortcut(
  id: string,
  handler: ShortcutHandler,
): () => void {
  const wrapped = (ev: Event) => {
    const detail = (ev as CustomEvent<ShortcutDetail>).detail;
    if (!detail) return;
    handler(detail.event);
  };
  target.addEventListener(channel(id), wrapped);
  return () => target.removeEventListener(channel(id), wrapped);
}

export function subscribeShortcutWithData(
  id: string,
  handler: (event: KeyboardEvent, data?: number) => void,
): () => void {
  const wrapped = (ev: Event) => {
    const detail = (ev as CustomEvent<ShortcutDetail>).detail;
    if (!detail) return;
    handler(detail.event, detail.data);
  };
  target.addEventListener(channel(id), wrapped);
  return () => target.removeEventListener(channel(id), wrapped);
}
