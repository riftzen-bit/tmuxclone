import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let driver: ChildProcessWithoutNullStreams | null = null;

const APP_BINARY = process.env.TMUX_E2E_BINARY
  ?? path.resolve(__dirname, "../src-tauri/target/debug/tmux");

export const config: WebdriverIO.Config = {
  hostname: "127.0.0.1",
  port: 4444,

  specs: [path.join(__dirname, "specs", "*.spec.ts")],
  maxInstances: 1,

  capabilities: [
    {
      browserName: "wry",
      "tauri:options": {
        application: APP_BINARY,
      },
    } as WebdriverIO.Capabilities,
  ],

  logLevel: "warn",
  bail: 0,
  waitforTimeout: 10_000,
  connectionRetryTimeout: 30_000,
  connectionRetryCount: 3,

  framework: "mocha",
  reporters: ["spec"],

  mochaOpts: {
    ui: "bdd",
    timeout: 30_000,
  },

  // Wayland sessions confuse the underlying WebKitGTK driver — force X11
  // so the spec runs deterministically on Fedora/GNOME hosts.
  beforeSession() {
    process.env.GDK_BACKEND = "x11";
  },

  // tauri-driver is a thin shim over WebKitWebDriver. We spawn it manually
  // before the session and kill it on completion.
  onPrepare() {
    driver = spawn("tauri-driver", [], { stdio: "inherit" });
  },

  onComplete() {
    driver?.kill();
    driver = null;
  },
};
