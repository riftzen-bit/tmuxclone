import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { Extension } from "@codemirror/state";

export function buildEditorTheme(): { editorTheme: Extension; highlight: Extension } {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback = "") => {
    const val = css.getPropertyValue(name).trim();
    return val || fallback;
  };

  const bg = v("--background", "#1e1e2e");
  const fg = v("--foreground", "#cdd6f4");
  const muted = v("--muted-foreground", "#a6adc8");
  const accent = v("--primary", "#89b4fa");
  const border = v("--border", "#313244");
  const selection = v("--accent", "#45475a");
  const card = v("--card", "#181825");

  const termRed = v("--term-red", "#f38ba8");
  const termGreen = v("--term-green", "#a6e3a1");
  const termYellow = v("--term-yellow", "#f9e2af");
  const termBlue = v("--term-blue", "#89b4fa");
  const termPurple = v("--term-purple", "#cba6f7");
  const termCyan = v("--term-cyan", "#94e2d5");

  const editorTheme = EditorView.theme(
    {
      "&": {
        color: fg,
        backgroundColor: bg,
        height: "100%",
      },
      ".cm-content": {
        caretColor: accent,
        fontFamily: "var(--font-mono)",
      },
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: accent },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        {
          backgroundColor: selection,
        },
      ".cm-activeLine": { backgroundColor: "rgba(255,255,255,0.03)" },
      ".cm-gutters": {
        backgroundColor: bg,
        color: muted,
        border: "none",
        borderRight: `1px solid ${border}`,
      },
      ".cm-activeLineGutter": { backgroundColor: "rgba(255,255,255,0.05)" },
      ".cm-scroller": { fontFamily: "var(--font-mono)" },
      ".cm-tooltip": {
        backgroundColor: card,
        color: fg,
        border: `1px solid ${border}`,
      },
      ".cm-panels": { backgroundColor: card, color: fg },
      ".cm-searchMatch": { backgroundColor: "rgba(255,200,0,0.25)" },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: "rgba(255,200,0,0.5)",
      },
    },
    { dark: true },
  );

  const highlight = syntaxHighlighting(
    HighlightStyle.define([
      { tag: t.keyword, color: termPurple, fontWeight: "500" },
      { tag: t.controlKeyword, color: termPurple, fontWeight: "500" },
      { tag: t.moduleKeyword, color: termPurple },
      { tag: [t.string, t.special(t.string)], color: termGreen },
      { tag: t.regexp, color: termGreen },
      { tag: t.number, color: termYellow },
      { tag: t.bool, color: termYellow },
      { tag: t.null, color: termYellow },
      { tag: t.comment, color: muted, fontStyle: "italic" },
      { tag: t.lineComment, color: muted, fontStyle: "italic" },
      { tag: t.blockComment, color: muted, fontStyle: "italic" },
      { tag: t.function(t.variableName), color: termBlue },
      { tag: t.function(t.propertyName), color: termBlue },
      { tag: t.propertyName, color: termCyan },
      { tag: t.className, color: termYellow },
      { tag: t.typeName, color: termYellow },
      { tag: t.tagName, color: termRed },
      { tag: t.attributeName, color: termCyan },
      { tag: t.operator, color: muted },
      { tag: t.punctuation, color: muted },
      { tag: t.bracket, color: muted },
      { tag: t.heading, color: termPurple, fontWeight: "600" },
      { tag: t.link, color: termBlue, textDecoration: "underline" },
      { tag: t.emphasis, fontStyle: "italic" },
      { tag: t.strong, fontWeight: "600" },
    ]),
  );

  return { editorTheme, highlight };
}
