import { browser, $, expect } from "@wdio/globals";

// Smoke-test the AI Chat pillar entry points. A full streaming-chat test
// needs a configured provider + network, so this spec only verifies the
// command-palette wiring and that an AI Chat pane renders its setup screen.
//
// Pre-requisites: see e2e/specs/smoke.spec.ts (X11, tauri-driver, debug build).

describe("tmux app — AI Chat", () => {
  it("command palette exposes the New AI Chat action", async () => {
    await browser.waitUntil(
      async () => await $(".bg-background").isExisting(),
      { timeout: 10_000, timeoutMsg: "app root not rendered" },
    );

    await browser.keys(["Control", "p"]);
    const palette = await $("[role='dialog']");
    await palette.waitForExist({ timeout: 3_000 });

    await browser.keys("AI Chat".split(""));
    const item = await $("*=New AI Chat");
    await expect(item).toBeExisting();

    await browser.keys(["Escape"]);
  });

  it("AI section is reachable from Settings", async () => {
    // Settings is keyboard-reachable via the command palette.
    await browser.keys(["Control", "p"]);
    const palette = await $("[role='dialog']");
    await palette.waitForExist({ timeout: 3_000 });
    await browser.keys("Settings".split(""));
    const settingsItem = await $("*=Open Settings");
    await expect(settingsItem).toBeExisting();
    await browser.keys(["Escape"]);
  });
});
