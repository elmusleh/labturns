import { defineConfig, devices } from "@playwright/test";

/**
 * Browser smoke tests against a running production build (`npm run build && npm start`)
 * backed by the LOCAL Supabase stack (sign-in codes are read from its Mailpit inbox).
 * Never point E2E_BASE_URL at production: the test creates and deletes a user.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
