import { test, expect, chromium } from "@playwright/test";

// Fast-3G profile (Lighthouse/Chrome DevTools): 1.6 Mbps down, 750 kbps up, 150 ms RTT, 4x CPU slowdown.
test("public tracking page is usable in < 3 s on throttled 3G", async ({ request }) => {
  const { featured } = await (await request.get("/api/demo")).json();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const t0 = Date.now();
  await page.goto(`/t/${featured.token}`, { waitUntil: "commit" });
  await expect(page.getByRole("heading", { level: 1 })).toContainText("المندوب بالطريق إليك", { timeout: 10000 });
  const statusMs = Date.now() - t0;
  await expect(page.locator(".leaflet-container")).toBeVisible({ timeout: 10000 });
  const mapMs = Date.now() - t0;
  console.log(`3G: status+ETA visible at ${statusMs} ms, map at ${mapMs} ms`);
  await browser.close();
  expect(statusMs).toBeLessThan(3000);
});
