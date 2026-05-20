import { browser, $, expect } from "@wdio/globals";

// P1.10 — Theme variants.
//
// For each of the 5 new themes, opens Settings → Appearance, clicks the
// theme tile by visible button text, then reads document.documentElement's
// --background CSS var and asserts the expected hex value.

interface ThemeCase {
  id: string;
  label: string;
  expectedBackground: string;
}

const THEMES: ThemeCase[] = [
  { id: "dracula", label: "Dracula", expectedBackground: "#282a36" },
  { id: "nord", label: "Nord", expectedBackground: "#2e3440" },
  { id: "gruvbox-dark", label: "Gruvbox Dark", expectedBackground: "#282828" },
  { id: "rose-pine", label: "Rosé Pine", expectedBackground: "#191724" },
  { id: "one-dark", label: "One Dark", expectedBackground: "#282c34" },
];

async function openSettingsViaPalette(): Promise<void> {
  // Close any open dialog first.
  const existing = await $("[role='dialog']");
  if (await existing.isExisting()) {
    await browser.keys(["Escape"]);
    await browser.waitUntil(
      async () => !(await existing.isExisting()),
      { timeout: 2_000, timeoutMsg: "could not dismiss pre-existing dialog" },
    );
  }

  await browser.keys(["Control", "p"]);
  const palette = await $("[role='dialog']");
  await palette.waitForExist({ timeout: 3_000 });
  await browser.keys(["s", "e", "t", "t", "i", "n", "g", "s"]);
  await browser.pause(150);
  await browser.keys(["Enter"]);

  await browser.waitUntil(
    async () => {
      const heading = await $("h1*=Settings");
      return await heading.isExisting();
    },
    { timeout: 5_000, timeoutMsg: "Settings page did not render" },
  );
}

async function readBackgroundVar(): Promise<string> {
  return browser.execute(() => {
    return getComputedStyle(document.documentElement)
      .getPropertyValue("--background")
      .trim();
  });
}

function normalizeColor(value: string): string {
  return value.replace(/\s+/g, "").toLowerCase();
}

describe("tmux app — theme variants", () => {
  before(async () => {
    await browser.waitUntil(
      async () => (await $(".bg-background").isExisting()),
      { timeout: 10_000, timeoutMsg: "app root not rendered" },
    );
  });

  for (const t of THEMES) {
    it(`applies ${t.label} (${t.id}) by setting --background to ${t.expectedBackground}`, async () => {
      await openSettingsViaPalette();

      // Theme tiles are <button> elements whose label includes the display name.
      const tile = await $(`button*=${t.label}`);
      await tile.waitForClickable({ timeout: 5_000 });
      await tile.click();

      await browser.waitUntil(
        async () => {
          const bg = normalizeColor(await readBackgroundVar());
          return bg === normalizeColor(t.expectedBackground);
        },
        {
          timeout: 3_000,
          timeoutMsg: `--background did not become ${t.expectedBackground} after clicking ${t.label}`,
        },
      );

      const bg = normalizeColor(await readBackgroundVar());
      expect(bg).toBe(normalizeColor(t.expectedBackground));
    });
  }
});
