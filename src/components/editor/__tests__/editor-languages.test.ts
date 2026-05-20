import { describe, it, expect } from "vitest";
import { labelForPath, languageForPath } from "../editor-languages";

describe("labelForPath", () => {
  it("recognises common extensions", () => {
    expect(labelForPath("src/foo.ts")).toBe("TypeScript");
    expect(labelForPath("src/foo.tsx")).toBe("TSX");
    expect(labelForPath("src/foo.js")).toBe("JavaScript");
    expect(labelForPath("lib.rs")).toBe("Rust");
    expect(labelForPath("a/b/c.py")).toBe("Python");
    expect(labelForPath("Cargo.toml")).toBe("TOML");
    expect(labelForPath("README.md")).toBe("Markdown");
  });

  it("falls back to uppercased extension for unknown types", () => {
    expect(labelForPath("data.xyz")).toBe("XYZ");
  });

  it("returns the uppercased whole name when there is no dot", () => {
    expect(labelForPath("Makefile")).toBe("MAKEFILE");
    expect(labelForPath("noext")).toBe("NOEXT");
  });
});

describe("languageForPath", () => {
  it("returns a LanguageSupport for known types", () => {
    expect(languageForPath("a.ts")).not.toBeNull();
    expect(languageForPath("a.rs")).not.toBeNull();
  });
  it("returns null for unknown types", () => {
    expect(languageForPath("a.xyz")).toBeNull();
  });
});
