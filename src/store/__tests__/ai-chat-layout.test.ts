import { describe, it, expect } from "vitest";
import { parseLayout } from "../index";
import type { LayoutNode, TabRecord } from "@/types/ipc";

function makeTab(layout_json: string): TabRecord {
  return {
    id: "tab-1",
    project_id: "proj-1",
    title: "test",
    cwd: "/tmp",
    command: null,
    args: [],
    sort_order: 0,
    created_at: "",
    layout_json,
  };
}

describe("parseLayout — ai_chat leaf", () => {
  // The chat pane is useless across reloads if the conversation binding is
  // dropped: the user would lose their history every time the app restarts.
  it("preserves the conversationId binding through a round-trip", () => {
    const original: LayoutNode = {
      type: "leaf",
      paneId: "pane-ai",
      kind: "ai_chat",
      cwd: "/tmp",
      command: null,
      args: [],
      conversationId: "conv-abc-123",
    };
    const parsed = parseLayout(makeTab(JSON.stringify(original)));
    expect(parsed).toMatchObject({
      type: "leaf",
      kind: "ai_chat",
      conversationId: "conv-abc-123",
    });
  });

  it("keeps a not-yet-started chat leaf (null conversationId) as ai_chat", () => {
    const original: LayoutNode = {
      type: "leaf",
      paneId: "pane-ai",
      kind: "ai_chat",
      cwd: "/tmp",
      command: null,
      args: [],
      conversationId: null,
    };
    const parsed = parseLayout(makeTab(JSON.stringify(original)));
    expect(parsed.type).toBe("leaf");
    if (parsed.type === "leaf") {
      expect(parsed.kind).toBe("ai_chat");
      expect(parsed.conversationId ?? null).toBeNull();
    }
  });
});
