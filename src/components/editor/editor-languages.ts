import type { LanguageSupport } from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { rust } from "@codemirror/lang-rust";
import { python } from "@codemirror/lang-python";
import { json } from "@codemirror/lang-json";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { markdown } from "@codemirror/lang-markdown";

export function languageForPath(path: string): LanguageSupport | null {
  const ext = path.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "ts":
      return javascript({ typescript: true });
    case "tsx":
      return javascript({ typescript: true, jsx: true });
    case "js":
    case "mjs":
    case "cjs":
      return javascript();
    case "jsx":
      return javascript({ jsx: true });
    case "rs":
      return rust();
    case "py":
    case "pyi":
      return python();
    case "json":
    case "jsonc":
      return json();
    case "css":
    case "scss":
    case "sass":
      return css();
    case "html":
    case "htm":
    case "xhtml":
      return html();
    case "md":
    case "mdx":
    case "markdown":
      return markdown();
    default:
      return null;
  }
}

export function labelForPath(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase();
  switch (ext) {
    case "ts":
      return "TypeScript";
    case "tsx":
      return "TSX";
    case "js":
    case "mjs":
    case "cjs":
      return "JavaScript";
    case "jsx":
      return "JSX";
    case "rs":
      return "Rust";
    case "py":
    case "pyi":
      return "Python";
    case "json":
    case "jsonc":
      return "JSON";
    case "css":
      return "CSS";
    case "scss":
      return "SCSS";
    case "sass":
      return "Sass";
    case "html":
    case "htm":
    case "xhtml":
      return "HTML";
    case "md":
    case "mdx":
    case "markdown":
      return "Markdown";
    case "toml":
      return "TOML";
    case "yaml":
    case "yml":
      return "YAML";
    case "sh":
    case "bash":
    case "zsh":
      return "Shell";
    case "go":
      return "Go";
    case "java":
      return "Java";
    case "kt":
    case "kts":
      return "Kotlin";
    case "c":
      return "C";
    case "h":
      return "C header";
    case "cpp":
    case "cc":
    case "cxx":
      return "C++";
    case "hpp":
    case "hh":
      return "C++ header";
    case "sql":
      return "SQL";
    case undefined:
      return "Plain text";
    default:
      return ext.toUpperCase();
  }
}
