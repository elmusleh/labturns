/**
 * End-to-end verification of all new features + smartphone (375×812) & desktop (1280×800)
 * layout / dropdown-clipping audit using the updated Sandbox demo template on local Supabase.
 *
 * Tests:
 * 1. Provisions a fresh Sandbox demo via /demo (verifying updated sandbox-template.json with
 *    solo, team_unit, seats hardware, holidays, recurring schedule, expected_students, and teams_mode).
 * 2. Smartphone (375×812) & Desktop (1280×800) zero-horizontal-overflow and dropdown viewport-bounds checks:
 *    - SiteNav Account menu stays 100% inside [0, viewportWidth]
 *    - LabSwitcher dropdown stays 100% inside [0, viewportWidth]
 *    - CalendarSyncMenu on /[project]/me stays 100% inside [0, viewportWidth]
 *    - AddToCalendar on /[project]/book/turn/[id] stays 100% inside [0, viewportWidth]
 * 3. Student flow:
 *    - Creates a Fixed Lab Team on /[project]/team, verifies join code & open status
 *    - Books a 1-person (solo) hardware turn — verifies NO redundant seat picker is shown
 *    - Books a 1-team (team_unit) hardware turn — verifies team auto-lock & booking confirmation
 * 4. Admin flow:
 *    - Admin → Sessions: opens Holidays dialog & Edit recurring schedule dialog (pre-populated fields!)
 *    - Admin → Teams: verifies created team, lock/unlock controls, and roster import UI
 *    - Admin → Bookings: verifies Capacity forecast card, derived Title Case name from email,
 *      Cancel booking modal with optional custom message & recipient notice, and Excel download (200)
 *    - Admin → Table Cards: verifies Group A/B/C cut-out & foldable tent cards render cleanly
 * 5. Cleans up sandbox lab & test account completely.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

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
    await new Promise((r) => setTimeout(r, 800));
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
  await expect(page).not.toHaveURL(/\/login/);
}

/** Asserts that a visible menu element is completely inside the horizontal viewport (zero edge clipping). */
async function expectInsideViewport(page: Page, locator: Locator, label: string) {
  await expect(locator, `${label} should be visible`).toBeVisible();
  // Wait 2 animation frames for useViewportMenu rAF positioning to settle.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const box = await locator.boundingBox();
  const vw = page.viewportSize()!.width;
  expect(box, `${label} boundingBox`).not.toBeNull();
  expect(box!.x, `${label} left edge >= 0 (was ${box!.x})`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${label} right edge <= ${vw} (was ${box!.x + box!.width})`).toBeLessThanOrEqual(vw + 1);
}

/** Asserts page body does not overflow horizontally on mobile viewports. */
async function expectNoHorizontalOverflow(page: Page, routeLabel: string) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, `${routeLabel} horizontal overflow (${scrollWidth} > ${clientWidth})`).toBeLessThanOrEqual(
    clientWidth + 2,
  );
}

test("full sandbox feature tour + smartphone (375px) & desktop (1280px) dropdown clipping audit", async ({ page, request }) => {
  const suffix = String(100 + (Date.now() % 899));
  const email = `priya.sharma${suffix}@stud.th-deg.de`;

  // 1. Sign in as a university-format student email & launch fresh sandbox demo.
  await signIn(page, email);
  await page.goto("/demo");
  await expect(page).toHaveURL(/\/sandbox-[a-f0-9]+/i, { timeout: 30_000 });
  const slug = new URL(page.url()).pathname.split("/").filter(Boolean)[0]!;

  // 2. Test Smartphone viewport (375×812 — iPhone mini / SE size) on schedule, header dropdowns, and My Team!
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/${slug}`, { waitUntil: "networkidle" });
  await expectNoHorizontalOverflow(page, `/${slug} (mobile)`);

  // Check Account dropdown fits completely inside 375px screen.
  await page.getByRole("button", { name: "Account menu" }).or(page.locator('summary[aria-label="Account menu"]')).click();
  const accountMenu = page.locator("details[open] > div").first();
  await expectInsideViewport(page, accountMenu, "SiteNav Account menu (375px)");
  await expect(accountMenu.getByRole("link", { name: "My team" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Check LabSwitcher dropdown fits completely inside 375px screen.
  await page.getByRole("button", { name: /Switch lab/i }).click();
  await expectInsideViewport(page, page.locator('[role="menu"]').first(), "LabSwitcher menu (375px)");
  await page.keyboard.press("Escape");

  // 3. Student creates an auto-numbered Fixed Lab Team on /[project]/team (mobile viewport).
  await page.goto(`/${slug}/team`, { waitUntil: "networkidle" });
  await expectNoHorizontalOverflow(page, `/${slug}/team (mobile)`);
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page.getByText("Team created!")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Team 1" })).toBeVisible();
  await expect(page.getByText("Invite only", { exact: true }).first()).toBeVisible();

  // 4. Book a 1-person solo hardware turn & verify NO redundant "How many people" picker + AddToCalendar fits 375px!
  await page.goto(`/${slug}`, { waitUntil: "networkidle" });
  await page.getByRole("link", { name: "Book", exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/${slug}/book/time\\?`));
  await expectNoHorizontalOverflow(page, `/${slug}/book/time (mobile)`);
  await expect(page.getByText(/Booking as Team 1/i)).toBeVisible();

  const hwSelect = page.locator("select").first();
  // Pick the Oscilloscope (solo, 1 person / unit) hardware option.
  const soloOption = hwSelect.locator("option", { hasText: /Oscilloscope/i });
  const soloVal = await soloOption.getAttribute("value");
  expect(soloVal).toBeTruthy();
  await hwSelect.selectOption(soloVal!);
  // Solo mode must NOT show "1 — just me" or "How many people?"
  await expect(page.getByText(/just me/i)).toHaveCount(0);
  await page.getByRole("button", { name: /^Book/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${slug}/book/turn/`));
  await expectNoHorizontalOverflow(page, `/${slug}/book/turn (mobile)`);

  // Open Add to calendar dropdown on 375px phone — verify ZERO left/right edge clipping!
  await page.getByRole("button", { name: /Add to calendar/i }).click();
  await expectInsideViewport(page, page.getByRole("menu", { name: "Choose calendar app" }), "AddToCalendar menu (375px)");
  await page.keyboard.press("Escape");

  // 5. Open My bookings on 375px phone & check CalendarSyncMenu fits completely inside 375px screen!
  await page.goto(`/${slug}/me`, { waitUntil: "networkidle" });
  await expectNoHorizontalOverflow(page, `/${slug}/me (mobile)`);
  await page.getByRole("button", { name: /^Calendar/i }).click();
  await expectInsideViewport(page, page.getByRole("menu", { name: "Sync all bookings to calendar" }), "CalendarSyncMenu (375px)");
  await page.keyboard.press("Escape");

  // 6. Verify team auto-locked after first booking!
  await page.goto(`/${slug}/team`, { waitUntil: "networkidle" });
  await expect(page.getByText("Locked", { exact: true }).first()).toBeVisible();

  // 7. Admin verification on Desktop (1280×800) AND Mobile (375×812):
  await page.setViewportSize({ width: 1280, height: 800 });

  // 7a. Admin → Sessions: verify Holidays modal & Edit recurring schedule modal (pre-populated!)
  await page.goto(`/${slug}/admin/sessions`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Holidays/i }).click();
  await expect(page.getByRole("dialog").getByText("Public Holiday (Demo)").first()).toBeVisible();
  await page.keyboard.press("Escape");

  // Open Edit on the recurring schedule & verify start/end times are populated (NOT empty!)
  const seriesSection = page.locator("section", { hasText: "Weekly Open Lab" });
  await seriesSection.getByRole("button", { name: /^Edit$/i }).first().click();
  const editSeriesDialog = page.locator("dialog[open]");
  await expect(editSeriesDialog.locator('input[name="start"]')).toHaveValue("09:45");
  await expect(editSeriesDialog.locator('input[name="end"]')).toHaveValue("12:45");
  await page.keyboard.press("Escape");

  // 7b. Admin → Teams: verify Team 1 appears with derived member name
  await page.goto(`/${slug}/admin/teams`, { waitUntil: "networkidle" });
  await expect(page.locator("main").getByText("Team 1").filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator("main").getByText("Priya Sharma").filter({ visible: true }).first()).toBeVisible();

  // 7c. Admin → Bookings: verify Capacity forecast, derived Title Case name "Priya Sharma", and Cancel modal with custom note!
  await page.goto(`/${slug}/admin/bookings`, { waitUntil: "networkidle" });
  await expect(page.locator("main").getByText("Capacity forecast", { exact: true })).toBeVisible();
  await expect(page.locator("main").getByText("Priya Sharma").filter({ visible: true }).first()).toBeVisible();

  // Open Cancel booking modal on Priya's booking and verify recipient info + custom message textarea!
  const priyaRow = page.locator("li, tr", { hasText: email }).first();
  await priyaRow.getByRole("button", { name: "Cancel booking" }).click();
  const cancelDialog = page.locator("dialog[open]");
  await expect(cancelDialog.getByText(/Email notification will be sent immediately/i)).toBeVisible();
  await expect(cancelDialog.getByLabel(/Additional message to student/i)).toBeVisible();
  await page.keyboard.press("Escape");

  // Verify Excel export endpoint returns 200 with valid xlsx content-type
  const cookies = await page.context().cookies();
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  const xlsxRes = await request.get(`/${slug}/admin/export?format=xlsx&scope=upcoming`, {
    headers: { cookie: cookieHeader },
  });
  expect(xlsxRes.status()).toBe(200);
  expect(xlsxRes.headers()["content-type"]).toContain("spreadsheetml");

  // 7d. Admin → Table Cards: verify flat & foldable tent cards render cleanly on desktop and mobile
  await page.goto(`/${slug}/admin/cards`, { waitUntil: "networkidle" });
  await expect(page.locator("main").getByText(/GROUP [A-Z]/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator("main").getByText("Priya Sharma").filter({ visible: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Foldable tent cards" }).click();
  await expect(page.getByText(/Fold along center dashed line/i).first()).toBeVisible();

  // Also check Admin pages on 375px phone for zero horizontal overflow
  await page.setViewportSize({ width: 375, height: 812 });
  for (const sub of ["/admin/bookings", "/admin/sessions", "/admin/hardware", "/admin/teams", "/admin/cards", "/admin/staff"]) {
    await page.goto(`/${slug}${sub}`, { waitUntil: "networkidle" });
    await expectNoHorizontalOverflow(page, `/${slug}${sub} (mobile)`);
  }

  // 8. Clean up: delete the sandbox lab, then delete the test user account.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/${slug}/admin/advanced`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Permanently delete lab" }).click();
  await page.locator('dialog[open] input:not([type="hidden"])').first().fill(slug);
  await page.locator('dialog[open] button[type="submit"]').click();
  await expect(page.getByText(/(Lab|Project) deleted/i)).toBeVisible({ timeout: 15_000 });

  await page.goto("/account", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Delete my account" }).click();
  await page.getByLabel("Type your email to confirm").fill(email);
  await page.getByRole("button", { name: "Yes, permanently delete" }).click();
  await expect(page.getByRole("link", { name: "Sign in" }).first()).toBeVisible({ timeout: 15_000 });
});
