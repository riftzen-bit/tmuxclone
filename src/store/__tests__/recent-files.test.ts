import { describe, it, expect, beforeEach } from "vitest";
import { useStore } from "../index";

describe("recentFiles", () => {
  beforeEach(() => {
    useStore.setState({ recentFiles: [] });
  });

  it("pushRecent prepends a path", () => {
    useStore.getState().pushRecent("/a.ts");
    expect(useStore.getState().recentFiles).toEqual(["/a.ts"]);
  });

  it("dedupes when pushing an existing path", () => {
    const { pushRecent } = useStore.getState();
    pushRecent("/a.ts");
    pushRecent("/b.ts");
    pushRecent("/a.ts");
    expect(useStore.getState().recentFiles).toEqual(["/a.ts", "/b.ts"]);
  });

  it("no-ops when pushing the head element again", () => {
    const { pushRecent } = useStore.getState();
    pushRecent("/a.ts");
    pushRecent("/a.ts");
    expect(useStore.getState().recentFiles).toEqual(["/a.ts"]);
  });

  it("caps the list at 50 entries", () => {
    const { pushRecent } = useStore.getState();
    for (let i = 0; i < 60; i++) pushRecent(`/file${i}.ts`);
    expect(useStore.getState().recentFiles.length).toBe(50);
    expect(useStore.getState().recentFiles[0]).toBe("/file59.ts");
    expect(useStore.getState().recentFiles[49]).toBe("/file10.ts");
  });
});
