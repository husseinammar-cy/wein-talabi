import { test, expect } from "@playwright/test";

// Run: npx playwright install chromium && npm run e2e   (dev server starts automatically)
test.beforeEach(async ({ request }) => { await request.post("/api/demo", { data: { action: "reset" } }); });

test("customer sees a moving courier, ETA range and stops-before-you without refreshing", async ({ page, request }) => {
  const { featured } = await (await request.get("/api/demo")).json();
  await page.goto(`/t/${featured.token}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("المندوب بالطريق إليك");
  await expect(page.getByText(/تستلم بين/)).toBeVisible();
  await expect(page.locator(".leaflet-container")).toBeVisible();
  const first = await page.locator(".mk-courier").first().boundingBox();
  await page.waitForTimeout(4000);
  const second = await page.locator(".mk-courier").first().boundingBox();
  expect(first && second && (first.x !== second.x || first.y !== second.y)).toBeTruthy();   // marker moved live
});

test("customer confirms a new order and shop sees the change within 2s", async ({ page, request, browser }) => {
  await request.post("/api/demo", { data: { action: "autopilot", value: false } });
  const { fresh } = await (await request.get("/api/demo")).json();
  const shop = await browser.newContext(); const sp = await shop.newPage();
  await sp.request.post("/api/auth", { data: { role: "shop", id: "s-layla", pin: "1111" } });
  await sp.goto("/shop"); await sp.getByRole("tab", { name: /الطلبات/ }).click();
  await page.goto(`/t/${fresh.token}`);
  await page.getByRole("button", { name: "أكّد طلبي" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("تم تأكيد الطلب");
  await expect(sp.locator("tr", { hasText: fresh.id })).toContainText("تم تأكيد الطلب", { timeout: 2500 });
});

test("courier phone number is never in the customer page", async ({ page, request }) => {
  const { featured } = await (await request.get("/api/demo")).json();
  await page.goto(`/t/${featured.token}`);
  expect(await page.content()).not.toMatch(/07700000001/);
  await expect(page.getByRole("link", { name: /اتصل بالمندوب/ })).toHaveAttribute("href", `/api/call/${featured.token}`);
});
