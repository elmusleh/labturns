/**
 * Sign-in page wording: the intro line, placeholder and email hint follow where you are going,
 * and a restricted lab warns (never blocks) about an address outside its domains.
 * Uses the seeded lab (domain-restricted in supabase/seed.sql). Read-only: sends no email.
 */
import { expect, test } from "@playwright/test";

const CODE = process.env.E2E_PROJECT_CODE ?? "mro-m-1-f26";

test("Sandbox sign-in explains the Sandbox and accepts any email", async ({ page }) => {
  await page.goto("/login?next=%2Fdemo");
  await expect(page.getByText(/Sign in to open your private Sandbox lab/)).toBeVisible();
  await expect(page.getByLabel("Email address")).toHaveAttribute("placeholder", "you@example.com");
  await expect(page.getByText("Any email address works.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Privacy" }).first()).toHaveAttribute("href", "/privacy");
});

test("lab sign-in names the lab, shows its domains, and warns about other addresses", async ({ page }) => {
  await page.goto(`/login?next=%2F${CODE}`);
  await expect(page.getByText(/^Sign in to continue to /)).toBeVisible();
  const email = page.getByLabel("Email address");
  await expect(email).toHaveAttribute("placeholder", /^you@[^@]+\.[a-z]+$/);
  await expect(page.getByText(/^This lab accepts @/)).toBeVisible();

  await email.fill("someone@example.com");
  await email.blur();
  await expect(page.getByText(/@example\.com addresses can't book in this lab\. You can still sign in/)).toBeVisible();
  // Warn only: the send button stays usable.
  await expect(page.getByRole("button", { name: "Send me a sign-in code" })).toBeEnabled();
});

test("plain sign-in, header Sign in keeps the page, and the site-wide privacy notice", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByText("No password needed. We'll email you a sign-in code.")).toBeVisible();

  await page.goto(`/${CODE}/guide`);
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute(
    "href",
    `/login?next=${encodeURIComponent(`/${CODE}/guide`)}`,
  );

  await page.goto("/privacy");
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { name: "Privacy notice" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to Labs" })).toBeVisible();
});
