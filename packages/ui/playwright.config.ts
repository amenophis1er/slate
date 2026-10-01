import { defineConfig, devices } from "@playwright/test";

// End-to-end checks against the built server. Not part of `pnpm test`; see e2e/board.spec.ts.
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 30_000,
  reporter: "list",
  use: { viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
});
