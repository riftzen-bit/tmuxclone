import { describe, it, expect } from "vitest";
import type { Terminal } from "@xterm/xterm";

import { useStore, terminalRegistry, pendingOutputByPaneId } from "../index";

describe("unregisterPane", () => {
  // PaneTree calls unregisterPane from an effect cleanup that re-runs on
  // every `tab` reference change (e.g. a layout re-save after a resize),
  // while the pane's TerminalView stays mounted. terminalRegistry and
  // pendingOutputByPaneId are owned by TerminalView's mount/unmount
  // lifecycle — if unregisterPane cleared them, the live terminal would be
  // orphaned, every later PTY_OUTPUT event would resolve to a missing
  // entry, and the pane would render blank. This is the regression that
  // left tiled-tab terminals empty.
  it("does not evict the live terminal owned by TerminalView", () => {
    const paneId = "pane-registry-test-1";
    const fakeTerm = {} as unknown as Terminal;
    terminalRegistry.set(paneId, fakeTerm);
    pendingOutputByPaneId.set(paneId, ["queued PTY output"]);

    useStore.getState().registerPane("tab-x", paneId);
    useStore.getState().unregisterPane(paneId);

    expect(terminalRegistry.get(paneId)).toBe(fakeTerm);
    expect(pendingOutputByPaneId.get(paneId)).toEqual(["queued PTY output"]);

    terminalRegistry.delete(paneId);
    pendingOutputByPaneId.delete(paneId);
  });

  // unregisterPane must still do its actual job: drop the pane→tab mapping
  // it owns. This guards against "fixing" the bug by gutting the action.
  it("still clears the pane to tab store mapping", () => {
    const paneId = "pane-registry-test-2";
    useStore.getState().registerPane("tab-y", paneId);
    expect(useStore.getState().tabIdByPaneId[paneId]).toBe("tab-y");

    useStore.getState().unregisterPane(paneId);
    expect(useStore.getState().tabIdByPaneId[paneId]).toBeUndefined();
  });
});
