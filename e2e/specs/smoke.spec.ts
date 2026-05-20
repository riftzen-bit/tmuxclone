import { browser, $, expect } from "@wdio/globals";

// Smoke-test that the app launches under tauri-driver and that the
// keyboard-driven palettes (which don't need a loaded project) respond.
//
// Pre-requisites:
//   - X11 session (not Wayland)
//   - `tauri-driver` on PATH (cargo install tauri-driver --locked)
//   - `WebKitWebDriver` on PATH (Fedora: webkit2gtk*/webkitgtk*)
//   - Debug binary built (pnpm tauri build --debug)
//
// Features F1–F3, F5 require an open project + file or repo and aren't
// driven from this spec — see e2e/README.md for the manual checklist.

describe("tmux app — smoke", () => {
  it("launches and shows the app root", async () => {
    await browser.waitUntil(
      async () => (await $(".bg-background").isExisting()),
      { timeout: 10_000, timeoutMsg: "app root not rendered" },
    );
  });

  it("F4: Cmd+E opens the recent files palette", async () => {
    await browser.keys(["Control", "e"]);
    const palette = await $("[role='dialog']");
    await palette.waitForExist({ timeout: 3_000 });
    await expect(palette).toBeExisting();
    await browser.keys(["Escape"]);
  });

  it("Cmd+P opens the command palette", async () => {
    await browser.keys(["Control", "p"]);
    const palette = await $("[role='dialog']");
    await palette.waitForExist({ timeout: 3_000 });
    await expect(palette).toBeExisting();
    await browser.keys(["Escape"]);
  });
});
