import {
  Bug,
  BookText,
  Box,
  Braces,
  Brain,
  Brush,
  Code2,
  Compass,
  Cpu,
  Database,
  DraftingCompass,
  Eye,
  Feather,
  FlaskConical,
  Flag,
  Gauge,
  Gem,
  GitBranch,
  Hammer,
  Layers,
  Lightbulb,
  ListChecks,
  Microscope,
  PenTool,
  Puzzle,
  Rocket,
  ScanSearch,
  ShieldCheck,
  SquareTerminal,
  Target,
  Telescope,
  Wand2,
  type LucideIcon,
} from "lucide-react";

// Semantic keyword → icon. First match wins, so order specific before broad.
// Covers both AI-role task domains and common dev/AI CLI tool names, since a
// single resolver serves roles, presets, and detected tools.
const KEYWORD_ICONS: [RegExp, LucideIcon][] = [
  [/architec/i, DraftingCompass],
  [/test|spec|\bqa\b/i, FlaskConical],
  [/bug|debug|\bfix\b/i, Bug],
  [/\bdoc|writer|write/i, BookText],
  [/plan/i, ListChecks],
  [/review|audit|lint/i, ScanSearch],
  [/secur/i, ShieldCheck],
  [/refactor|clean|simplif/i, Brush],
  [/explor|research|investigat/i, Telescope],
  [/build|compile|resolver/i, Hammer],
  [/perf|optim|speed/i, Gauge],
  [/data|\bdb\b|sql|database/i, Database],
  [/codex/i, SquareTerminal],
  [/opencode|open code/i, Braces],
  [/claude/i, Feather],
  [/gemini/i, Gem],
  [/gpt|copilot|aider|cursor|\bai\b/i, Brain],
  [/git|commit|branch/i, GitBranch],
];

// Distinct fallbacks for items with no keyword hit — hashed by name so the
// choice is stable across renders and visually different per item.
const FALLBACK_POOL: LucideIcon[] = [
  Compass,
  Rocket,
  Lightbulb,
  Code2,
  Cpu,
  PenTool,
  Microscope,
  Box,
  Layers,
  Puzzle,
  Target,
  Flag,
  Wand2,
  Eye,
];

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

/**
 * Pick a distinct, semantically meaningful icon for a named item (AI role,
 * spawn preset, or detected tool). Falls back to a name-hashed icon so two
 * unrelated items never collide on the same generic glyph.
 */
export function pickItemIcon(name: string): LucideIcon {
  for (const [pattern, icon] of KEYWORD_ICONS) {
    if (pattern.test(name)) return icon;
  }
  return FALLBACK_POOL[hashString(name) % FALLBACK_POOL.length];
}
