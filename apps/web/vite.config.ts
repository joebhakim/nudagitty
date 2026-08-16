import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { defineConfig } from "vite";

const root = dirname(fileURLToPath(import.meta.url));

// Short commit of the build, surfaced to analytics so a session can be tied to the
// deploy it ran on. Falls back to "dev" outside a git checkout.
let appVersion = "dev";
try {
  appVersion = execSync("git rev-parse --short HEAD", { cwd: root }).toString().trim() || "dev";
} catch {
  appVersion = "dev";
}

export default defineConfig({
  root,
  define: {
    __APP_VERSION__: JSON.stringify(appVersion)
  },
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        // The app plus standalone review/explainer artifacts. Vite serves each HTML entry directly in dev
        // and emits the same path in production.
        main: resolve(root, "index.html"),
        gallery: resolve(root, "gallery.html"),
        "joint-lab": resolve(root, "joint-lab.html"),
        effects: resolve(root, "effects.html"),
        dependence: resolve(root, "dependence.html"),
        modeling: resolve(root, "modeling.html"),
        "setup-summary": resolve(root, "setup-summary.html"),
        // Prototype-only: side-by-side design variants for editor chrome (see src/uilab/).
        "ui-lab": resolve(root, "ui-lab.html")
      }
    }
  },
  resolve: {
    alias: {
      "@nudagitty/core": resolve(root, "../../packages/core/src/index.ts"),
      "@nudagitty/analysis-worker": resolve(root, "../../packages/analysis-worker/src/index.ts"),
      "@nudagitty/sim-worker": resolve(root, "../../packages/sim-worker/src/index.ts")
    }
  },
  server: {
    port: 5173,
    strictPort: false
  },
  preview: {
    allowedHosts: ["nudag.joeha.kim", "gallery.nudag.joeha.kim", "canary-nudag.joeha.kim"]
  }
});
