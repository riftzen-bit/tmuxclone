import * as api from "@/lib/tauri";

const STORAGE_KEY = "shortcut_bindings";

export async function loadBindingOverrides(): Promise<Record<string, string>> {
  try {
    const raw = await api.getAppState(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string") out[k] = v;
      }
      return out;
    }
    return {};
  } catch (e) {
    console.warn("loadBindingOverrides: failed", e);
    return {};
  }
}

export async function saveBindingOverrides(
  overrides: Record<string, string>,
): Promise<void> {
  try {
    await api.setAppState(STORAGE_KEY, JSON.stringify(overrides));
  } catch (e) {
    console.warn("saveBindingOverrides: failed", e);
  }
}
