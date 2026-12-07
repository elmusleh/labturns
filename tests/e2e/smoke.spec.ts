/**
 * Launch smoke test: public pages and redirects, then one student's whole
 * journey — sign in with the emailed code, book a seat, free it, delete the
 * account. Needs the local Supabase stack (Mailpit on :54324) and an app built
 * without Turnstile or with Cloudflare's always-pass test key.
 */
import { expect, test, type Page } from "@playwright/test";

const CODE = process.env.E2E_PROJECT_CODE ?? "mro-m-1-f26";
const MAILPIT = process.env.E2E_MAILPIT_URL ?? "http://127.0.0.1:54324";

async function signInCode(email: string): Promise<string> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const { messages = [] } = (await res.json()) as { messages?: { ID: string }[] };
    if (messages[0]) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${messages[0].ID}`)).json()) as { Text: string };
      const code = msg.Text.match(/\b\d{6}\b/)?.[0];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`no sign-in email for ${email}`);
}

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send me a sign-in code" }).click();
  await expect(page.getByLabel("Code")).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Code").fill(await signInCode(email));
  await page.getByRole("button", { name: "Sign in" }).click();
  // Sign-in returns to the page that asked for it (here the project's booking page), else the project list.
  await expect(page).not.toHaveURL(/\/login/);
}

test("home page opens a project by code; project URLs and redirects", async ({ page, request }) => {
  await page.goto("/");
  // Signed-out visitors see the landing hero.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/fair turns on shared lab hardware/i);
  // Projects aren't listed publicly, and visitors get no admin tools.
  await expect(page.getByRole("heading", { name: "Manage projects" })).toHaveCount(0);
  await expect(page.locator("link[rel=manifest]")).toHaveAttribute("href", "/manifest.webmanifest");

  // A wrong code explains itself and keeps what was typed.
  await page.getByLabel("Lab code or link").fill("no-such-course");
  await page.getByRole("button", { name: "Open lab" }).click();
  await expect(page.getByText(/No (project|lab) has that code/i)).toBeVisible();
  await expect(page.getByLabel("Lab code or link")).toHaveValue("no-such-course");

  // The code works however it's typed (here in capitals with spaces).
  await page.getByLabel("Lab code or link").fill(` ${CODE.toUpperCase().replace(/-/g, " ")} `);
  await page.getByRole("button", { name: "Open lab" }).click();
  await expect(page).toHaveURL(new RegExp(`/${CODE}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/schedule/i);

  // Going home, this device now remembers the lab under "Your labs".
  await page.goto("/");
  await expect(page.locator("#your-labs li a").first()).toHaveAttribute("href", `/${CODE}`);

  // Old links (emails, bookmarks) land on the same page inside the default project.
  await page.goto("/guide");
  await expect(page).toHaveURL(new RegExp(`/${CODE}/guide$`));
  await page.goto(`/${CODE.toUpperCase()}/privacy`);
  await expect(page).toHaveURL(new RegExp(`/${CODE}/privacy$`));

  // A mistyped code in the address bar is a friendly 404 that points home.
  const missing = await page.goto(`/${CODE}-typo`);
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: /doesn.t exist/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Find your project" })).toHaveAttribute("href", "/");

  // Security headers.
  const res = await request.get(`/${CODE}`);
  expect(res.headers()["content-security-policy"]).toContain("'strict-dynamic'");
  expect(res.headers()["x-frame-options"]).toBe("DENY");
});

test("a student signs in, books, frees the seat and deletes the account", async ({ page }) => {
  const email = `e2e-${Date.now()}@stud.th-deg.de`;
  await signIn(page, email);
  await page.goto(`/${CODE}`);

  // Book the first bookable time with the first hardware type.
  await page.getByRole("link", { name: "Book", exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/${CODE}/book/time\\?`));
  const hardware = page.locator("select").first();
  await hardware.selectOption({ index: 1 });
  await page.getByRole("button", { name: /^Book group/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${CODE}/book/turn/`));
  await expect(page.locator("main").getByText(/^Your booking is confirmed\./)).toBeVisible();

  // Add to calendar dropdown offers 1-click Google Calendar, Outlook, and .ics, and closes on Escape.
  await page.getByRole("button", { name: /Add to calendar/ }).click();
  await expect(page.getByRole("menuitem", { name: /Google Calendar/ })).toHaveAttribute("href", /calendar\.google\.com/);
  await expect(page.getByRole("menuitem", { name: /Outlook/ })).toHaveAttribute("href", /outlook\.office\.com/);
  await expect(page.getByRole("menuitem", { name: /Apple/ })).toHaveAttribute("href", /\/ics$/);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Choose calendar app" })).toHaveCount(0);

  // Free it again.
  await page.getByRole("button", { name: /^Free my/ }).click();
  await page.getByRole("button", { name: "Yes, free it" }).click();
  await expect(page).toHaveURL(new RegExp(`/${CODE}/me`));
  await expect(page.locator("main").getByText(/^Booking cancelled/)).toBeVisible();

  // The lab is now under "Your labs" on the home page, on the account.
  await page.goto("/");
  await expect(page.locator("#your-labs").getByRole("link", { name: "My bookings" })).toHaveCount(0);
  await expect(page.locator("#your-labs").getByRole("link", { name: "Open", exact: true }).first()).toHaveAttribute("href", `/${CODE}`);
  await page.goto(`/${CODE}/me`);

  // GDPR self-service: follow the link to My account, delete via typed confirmation, then signed out.
  await page.getByRole("link", { name: /My account/ }).click();
  await expect(page).toHaveURL(/\/account/);
  await page.getByRole("button", { name: "Delete my account" }).click();
  await page.getByLabel("Type your email to confirm").fill(email);
  await page.getByRole("button", { name: "Yes, permanently delete" }).click();
  await expect(page).toHaveURL(/\/\?ok=account_deleted/);
  await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible();
});

test("public platform pages render with clean heading hierarchy and ARIA landmarks", async ({ page }) => {
  for (const path of ["/", "/contact", "/privacy", "/terms", "/impressum"]) {
    const res = await page.goto(path, { waitUntil: "domcontentloaded" });
    expect(res?.status(), `${path} status`).toBe(200);
    const audit = await page.evaluate(() => {
      const headings = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) => Number(h.tagName[1]));
      const skipped: number[] = [];
      for (let i = 1; i < headings.length; i++) {
        if (headings[i] > headings[i - 1] + 1) skipped.push(headings[i]);
      }
      const brokenLabelledBy = [...document.querySelectorAll("[aria-labelledby]")]
        .filter((el) => !document.getElementById(el.getAttribute("aria-labelledby") ?? ""))
        .map((el) => el.getAttribute("aria-labelledby"));
      return {
        h1Count: document.querySelectorAll("h1").length,
        mainCount: document.querySelectorAll("main").length,
        skipped,
        brokenLabelledBy,
      };
    });
    expect(audit.h1Count, `${path} h1 count`).toBe(1);
    expect(audit.mainCount, `${path} main count`).toBe(1);
    expect(audit.skipped, `${path} skipped heading levels`).toEqual([]);
    expect(audit.brokenLabelledBy, `${path} broken aria-labelledby`).toEqual([]);
  }
});

test("mobile landing comparison table freezes both Feature and LabTurns columns", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const scroller = page.locator("section[aria-labelledby='compare-title'] div.overflow-x-auto");
  await expect(scroller).toBeVisible();
  const featureTh = scroller.locator("thead th").nth(0);
  const labturnsTh = scroller.locator("thead th").nth(1);
  const thirdTh = scroller.locator("thead th").nth(2);

  const before = {
    featureX: (await featureTh.boundingBox())!.x,
    labturnsX: (await labturnsTh.boundingBox())!.x,
    thirdX: (await thirdTh.boundingBox())!.x,
  };
  await scroller.evaluate((el) => {
    el.scrollLeft = 200;
  });
  const after = {
    featureX: (await featureTh.boundingBox())!.x,
    labturnsX: (await labturnsTh.boundingBox())!.x,
    thirdX: (await thirdTh.boundingBox())!.x,
  };
  expect(Math.abs(after.featureX - before.featureX)).toBeLessThan(2);
  expect(Math.abs(after.labturnsX - before.labturnsX)).toBeLessThan(2);
  expect(after.thirdX).toBeLessThan(before.thirdX - 50);
});

test("footer icon theme switcher persists via cookie across reload", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const group = page.getByRole("group", { name: "Theme" });
  await expect(group).toBeVisible();

  await group.getByRole("button", { name: "Dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await group.getByRole("button", { name: "Light theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await group.getByRole("button", { name: "System theme" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-theme");
});
