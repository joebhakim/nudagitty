import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.NUDAGITTY_E2E_PORT ?? 5173);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests",
  testIgnore: [
    ...(process.env.NUDAGITTY_UILAB === "1" ? [] : ["**/uilab-shot.spec.ts"]),
    ...(process.env.NUDAGITTY_SCREENSHOTS === "1" ? [] : ["**/example-screenshots.spec.ts"]),
    ...(process.env.NUDAGITTY_RESPONSIVE === "1" ? [] : ["**/responsive-screenshots.spec.ts"]),
    ...(process.env.NUDAGITTY_GALLERY === "1" ? [] : ["**/gallery.spec.ts"]),
    ...(process.env.NUDAGITTY_APPSTATES === "1" ? [] : ["**/app-states.spec.ts"]),
    ...(process.env.NUDAGITTY_A6 === "1" ? [] : ["**/simulation-oracle.spec.ts"]),
    ...(process.env.NUDAGITTY_B4 === "1" ? [] : ["**/authoring-resolution-oracle.spec.ts"])
  ],
  fullyParallel: true,
  use: {
    baseURL,
    trace: "on-first-retry",
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } }
      : {})
  },
  webServer: {
    command: `npm run dev -- --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: true,
    timeout: 120_000
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } }
  ]
});
