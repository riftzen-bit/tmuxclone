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

describe("parseLayout", () => {
  it("defaults to terminal kind for legacy leaves", () => {
    const node = parseLayout(makeTab(""));
    expect(node.type).toBe("leaf");
    if (node.type === "leaf") {
      expect(node.kind).toBe("terminal");
    }
  });

  it("round-trips a diff leaf without mangling kind", () => {
    const original: LayoutNode = {
      type: "leaf",
      paneId: "p1",
      kind: "diff",
      cwd: "/tmp",
      command: null,
      args: [],
      filePath: "/tmp/a.ts",
      projectPath: "/tmp",
    };
    const parsed = parseLayout(makeTab(JSON.stringify(original)));
    expect(parsed).toMatchObject({
      type: "leaf",
      kind: "diff",
      filePath: "/tmp/a.ts",
      projectPath: "/tmp",
    });
  });

  it("falls back to single-leaf layout when JSON is malformed", () => {
    const parsed = parseLayout(makeTab("{not json"));
    expect(parsed.type).toBe("leaf");
  });
});
