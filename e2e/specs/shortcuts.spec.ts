import { browser, $, $$, expect } from "@wdio/globals";

// P1.10 — Rebindable shortcut registry.
//
// Drives Settings → Keyboard shortcuts. Rebinds the "Command palette"
// (palette.command, default Mod+P) to Ctrl+Shift+K, verifies the old
// combo no longer fires while the new combo does, then resets all
// bindings so subsequent specs start clean.
//
// Pre-requisites match smoke.spec.ts (X11 + tauri-driver + debug build).

async function openCommandPalette(): Promise<void> {
  await browser.keys(["Control", "p"]);
  const palette = await $("[role='dialog']");
  await palette.waitForExist({ timeout: 3_000 });
}

async function closeDialogIfOpen(): Promise<void> {
  const palette = await $("[role='dialog']");
  if (await palette.isExisting()) {
    await browser.keys(["Escape"]);
    await browser.waitUntil(
      async () => !(await palette.isExisting()),
      { timeout: 2_000, timeoutMsg: "dialog did not close on Escape" },
    );
  }
}

async function openSettingsViaPalette(): Promise<void> {
  await closeDialogIfOpen();
  await openCommandPalette();
  // Type "settings" into the cmdk input and press Enter on the
  // "Open Settings" item.
  await browser.keys(["s", "e", "t", "t", "i", "n", "g", "s"]);
  await browser.pause(150);
  await browser.keys(["Enter"]);
  // Settings root has a sticky header with the title "Settings".
  await browser.waitUntil(
    async () => {
      const heading = await $("h1*=Settings");
      return await heading.isExisting();
    },
    { timeout: 5_000, timeoutMsg: "Settings page did not render" },
  );
}

async function clickNavLink(label: string): Promise<void> {
  // SettingsNav renders <a><span>{label}</span></a>; click via text.
  const link = await $(`nav[aria-label='Settings sections'] a*=${label}`);
  await link.waitForExist({ timeout: 3_000 });
  await link.click();
}

describe("tmux app — rebindable shortcuts", () => {
  it("rebinds the command palette and verifies the old combo is inert", async () => {
    await browser.waitUntil(
      async () => (await $(".bg-background").isExisting()),
      { timeout: 10_000, timeoutMsg: "app root not rendered" },
    );

    // 1–3. Open Settings via command palette and navigate to Shortcuts.
    await openSettingsViaPalette();
    await clickNavLink("Keyboard shortcuts");

    // 4. Find the "Command palette" row and click its Rebind button.
    // Each SettingRow renders title="Command palette" with a sibling
    // control area holding the <kbd> and "Rebind" Button.
    const row = await $(
      "//div[contains(@class,'text-sm') and contains(@class,'text-foreground') and normalize-space()='Command palette']/ancestor::div[contains(@class,'flex')][1]",
    );
    await row.waitForExist({ timeout: 5_000 });
    const rebindBtn = await row.$("button*=Rebind");
    await rebindBtn.waitForClickable({ timeout: 3_000 });
    await rebindBtn.click();

    // 5. Modal opens — record Ctrl+Shift+K.
    const modal = await $("[role='dialog']");
    await modal.waitForExist({ timeout: 3_000 });
    await browser.keys(["Control", "Shift", "k"]);
    await browser.pause(150);

    // 6. Click Save (the modal's Save button).
    const saveBtn = await modal.$("button*=Save");
    await saveBtn.waitForClickable({ timeout: 3_000 });
    await saveBtn.click();
    await browser.waitUntil(
      async () => !(await modal.isExisting()),
      { timeout: 3_000, timeoutMsg: "rebind modal did not close after Save" },
    );

    // 7. Close Settings. Easiest path: open the command palette again
    //    and trigger the "Open Settings" toggle (which now switches the
    //    view back to terminal). Use the NEW shortcut Ctrl+Shift+K.
    await browser.keys(["Control", "Shift", "k"]);
    const paletteAfterRebind = await $("[role='dialog']");
    await paletteAfterRebind.waitForExist({
      timeout: 3_000,
      timeoutMsg: "new shortcut Ctrl+Shift+K did not open the palette",
    });
    // 9. (Reordered for efficiency.) Assert new combo works.
    await expect(paletteAfterRebind).toBeExisting();

    // Select "Open Settings" toggle to leave settings view.
    await browser.keys(["s", "e", "t", "t", "i", "n", "g", "s"]);
    await browser.pause(150);
    await browser.keys(["Enter"]);
    await browser.waitUntil(
      async () => !(await paletteAfterRebind.isExisting()),
      { timeout: 3_000, timeoutMsg: "palette did not close after Enter" },
    );

    // 8. Old combo Mod+P must NOT open the palette anymore.
    await browser.keys(["Control", "p"]);
    await browser.pause(400);
    const dialogs = await $$("[role='dialog']");
    expect(await dialogs.length).toBe(0);

    // 10. Clean up — re-enter settings using the new combo, hit "Reset all".
    await browser.keys(["Control", "Shift", "k"]);
    const cleanupPalette = await $("[role='dialog']");
    await cleanupPalette.waitForExist({ timeout: 3_000 });
    await browser.keys(["s", "e", "t", "t", "i", "n", "g", "s"]);
    await browser.pause(150);
    await browser.keys(["Enter"]);
    await browser.waitUntil(
      async () => {
        const heading = await $("h1*=Settings");
        return await heading.isExisting();
      },
      { timeout: 5_000, timeoutMsg: "Settings did not re-render for cleanup" },
    );
    await clickNavLink("Keyboard shortcuts");
    const resetBtn = await $("button*=Reset all");
    await resetBtn.waitForClickable({ timeout: 3_000 });
    await resetBtn.click();

    // Verify default combo Mod+P is restored by re-opening the palette.
    // (Get back to terminal first.)
    await browser.keys(["Control", "p"]);
    const restoredPalette = await $("[role='dialog']");
    await restoredPalette.waitForExist({
      timeout: 3_000,
      timeoutMsg: "default Ctrl+P did not work after Reset all",
    });
    await browser.keys(["s", "e", "t", "t", "i", "n", "g", "s"]);
    await browser.pause(150);
    await browser.keys(["Enter"]);
    await closeDialogIfOpen();
  });
});
