import { defineConfig, devices } from "@playwright/test";

const PORT = 3510;

export default defineConfig({
  testDir: "./e2e",
  globalTeardown: "./e2e/global-teardown.ts",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  webServer: {
    command: "rm -f ./data/e2e-test.db && npm run build && npm run start -- -p " + PORT,
    url: `http://localhost:${PORT}/en/dashboard`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      NEXT_DIST_DIR: ".next-e2e",
      NEXT_TSCONFIG: "tsconfig.e2e.json",
      SOLVENT_DB_PATH: "./data/e2e-test.db",
      // Never fall back to a real payslip folder from .env.local in tests.
      SOLVENT_PAYSLIP_FOLDER: "",
      // Never call the real INE from tests: this address refuses connections.
      SOLVENT_INE_URL: "http://127.0.0.1:9/ine",
    },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
