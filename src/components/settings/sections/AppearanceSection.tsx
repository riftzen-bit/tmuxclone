import { Palette } from "lucide-react";

import { useStore, THEME_VARIANTS } from "@/store";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  NumberRange,
  Selector,
  SettingRow,
  SettingsSection,
} from "../SettingsShell";

const SECTION_ID = "appearance";

const VARIANT_LABELS: Record<string, string> = {
  default: "Default",
  "catppuccin-mocha": "Catppuccin Mocha",
  "tokyo-night": "Tokyo Night",
  solarized: "Solarized Dark",
  dracula: "Dracula",
  nord: "Nord",
  "gruvbox-dark": "Gruvbox Dark",
  "rose-pine": "Rosé Pine",
  "one-dark": "One Dark",
};

const THEME_FAMILIES: Array<{ name: string; variants: string[] }> = [
  { name: "System", variants: ["default"] },
  {
    name: "Dark editor",
    variants: ["dracula", "tokyo-night", "one-dark", "gruvbox-dark"],
  },
  {
    name: "Pastel",
    variants: ["catppuccin-mocha", "rose-pine", "nord"],
  },
  { name: "Solarized", variants: ["solarized"] },
];

const DEFAULT_SWATCH = {
  "--background": "#0a0a0a",
  "--primary": "#f5f5f5",
  "--accent": "#262626",
  "--foreground": "#fafafa",
};

function swatchFor(variant: string) {
  if (variant === "default") return DEFAULT_SWATCH;
  const p = THEME_VARIANTS[variant] ?? {};
  return {
    "--background": p["--background"] ?? DEFAULT_SWATCH["--background"],
    "--primary": p["--primary"] ?? DEFAULT_SWATCH["--primary"],
    "--accent": p["--accent"] ?? DEFAULT_SWATCH["--accent"],
    "--foreground": p["--foreground"] ?? DEFAULT_SWATCH["--foreground"],
  };
}

export function AppearanceSection() {
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const themeVariant = useStore((s) => s.themeVariant);
  const setThemeVariant = useStore((s) => s.setThemeVariant);

  return (
    <SettingsSection
      id={SECTION_ID}
      title="Appearance"
      description="Theme, font, and color palette"
      icon={<Palette className="h-4 w-4" />}
    >
      <SettingRow
        sectionId={SECTION_ID}
        title="Color mode"
        description="Light, dark, or follow system"
        searchTerms="theme color mode dark light system"
        control={
          <Selector
            value={settings.theme}
            onChange={(v) =>
              void updateSettings({ theme: v as typeof settings.theme })
            }
            options={[
              { value: "dark", label: "Dark" },
              { value: "light", label: "Light" },
              { value: "system", label: "System" },
            ]}
          />
        }
      />

      <SettingRow
        sectionId={SECTION_ID}
        title="Font family"
        description="Used in terminals"
        searchTerms="font family typeface monospace"
        control={
          <Input
            value={settings.font_family}
            onChange={(e) =>
              void updateSettings({ font_family: e.target.value })
            }
            className="h-8 w-64 text-xs"
          />
        }
      />

      <SettingRow
        sectionId={SECTION_ID}
        title="Terminal font size"
        searchTerms="font size terminal"
        control={
          <NumberRange
            value={settings.font_size}
            onChange={(v) => void updateSettings({ font_size: v })}
            min={10}
            max={24}
            unit="px"
          />
        }
      />

      <SettingRow
        sectionId={SECTION_ID}
        title="Theme variant"
        description="Color palette applied to the whole app"
        searchTerms="theme variant palette dracula nord gruvbox rose pine one dark catppuccin tokyo solarized"
        control={
          <span className="text-[11px] text-muted-foreground">Pick below</span>
        }
      />

      {THEME_FAMILIES.map((family) => (
        <div key={family.name} className="mt-3">
          <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {family.name}
          </h4>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {family.variants.map((v) => {
              const sw = swatchFor(v);
              const active = themeVariant === v;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => void setThemeVariant(v)}
                  className={cn(
                    "group flex flex-col gap-2 rounded-lg border p-3 text-left transition-colors",
                    active
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-foreground/30",
                  )}
                  aria-pressed={active}
                >
                  <div
                    className="flex h-12 overflow-hidden rounded-md border border-border/40"
                    aria-hidden
                  >
                    <span
                      className="flex-1"
                      style={{ background: sw["--background"] }}
                    />
                    <span
                      className="flex-1"
                      style={{ background: sw["--accent"] }}
                    />
                    <span
                      className="flex-1"
                      style={{ background: sw["--primary"] }}
                    />
                    <span
                      className="flex-1"
                      style={{ background: sw["--foreground"] }}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-foreground">
                      {VARIANT_LABELS[v] ?? v}
                    </span>
                    {active && (
                      <span className="text-[10px] font-medium text-primary">
                        Active
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </SettingsSection>
  );
}
