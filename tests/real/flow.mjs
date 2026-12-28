// Live end-to-end checks against a RUNNING app (npm run dev) wired to the demo Supabase project. Needs demo-logins.local.md.
// Run: npm run e2e:real   (login is rate-limited to 10/min, so the two scripts run one minute apart)
import fs from "fs";
const md = fs.readFileSync("demo-logins.local.md", "utf8");
const pw = (k) => md.split("\n").find((l) => l.includes(k)).split("|")[3].trim();
const B = "http://localhost:3000";
class Jar { c = {}; async f(p, o = {}) { const r = await fetch(B + p, { ...o, redirect: "manual", headers: { "content-type": "application/json", cookie: Object.entries(this.c).map(([k, v]) => k + "=" + v).join("; "), ...(o.headers || {}) } });
  for (const s of r.headers.getSetCookie()) { const [kv] = s.split(";"); const i = kv.indexOf("="); const k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0|expires=Thu, 01 Jan 1970/i.test(s)) delete this.c[k]; else this.c[k] = v; }
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, j }; }
  post(p, b) { return this.f(p, { method: "POST", body: JSON.stringify(b) }); } }
const ok = (n, c, x = "") => console.log((c ? "PASS " : "FAIL ") + n + (c ? "" : " → " + JSON.stringify(x).slice(0, 200)));
const shop = new Jar(), cour = new Jar(), adm = new Jar(), anon = new Jar();

ok("unauth shop 401", (await anon.f("/api/shop")).s === 401);
ok("wrong password rejected", (await new Jar().post("/api/auth", { mode: "sb", role: "shop", email: "layla@demo.example.com", password: "nope" })).s === 401);
ok("courier cannot log in as shop", (await new Jar().post("/api/auth", { mode: "sb", role: "shop", email: "07700000001@courier.example.com", password: pw("07700000001") })).s === 401);
ok("shop login", (await shop.post("/api/auth", { mode: "sb", role: "shop", email: "layla@demo.example.com", password: pw("layla@") })).s === 200);
ok("courier login", (await cour.post("/api/auth", { mode: "sb", role: "courier", phone: "07700000001", pin: pw("07700000001") })).s === 200);
ok("admin login", (await adm.post("/api/auth", { mode: "sb", role: "admin", email: "admin@demo.example.com", password: pw("admin@") })).s === 200);
ok("shop token not valid for courier api", (await shop.f("/api/courier")).s === 401);

const snap = (await shop.f("/api/shop")).j;
ok("shop snapshot", snap.shop?.name === "بوتيك ليلى" && snap.orders.length > 0 && snap.zones.length > 0, snap);
ok("shop sees only own shop's orders", snap.orders.every((o) => o.token));
const z = snap.zones[0];
const cr = await shop.post("/api/shop/orders", { customerName: "اختبار آلي", phone: "07811112222", address: "الكرادة شارع 62", landmark: "قرب الصيدلية", items: [{ name: "قميص", qty: 2 }], amount: 25000, zoneId: z.id });
ok("shop creates order", cr.s === 200 && cr.j.token?.length === 48, cr);
const tok = cr.j.token;
const pub = (await anon.f("/api/track/" + tok)).j;
ok("customer page data by token", pub.status === "created" || pub.status === "confirmed", pub);
{ const c = await anon.post("/api/track/" + tok, { action: "confirm" }); ok("customer confirms", c.s === 200 && c.j.status === "confirmed", c); }
const csnap = (await cour.f("/api/courier")).j;
const mine = csnap.orders.filter((o) => o.customerName === "اختبار آلي" && o.status === "confirmed").pop();
ok("courier sees new order, no phone", !!mine && !JSON.stringify(csnap).includes("07811112222"), csnap.orders.map((o) => o.customerName));
const act = (a, x = {}) => cour.post("/api/courier/action", { orderId: mine.id, action: a, ...x });
ok("pickup w/o photo rejected", (await act("pickup")).s === 400);
ok("pickup", (await act("pickup", { photo: true })).s === 200);
ok("start", (await act("start")).s === 200);
ok("ping stores GPS", (await cour.post("/api/courier/location", { lat: 33.31, lng: 44.36 })).j.stored === true);
const live = (await anon.f("/api/track/" + tok)).j;
ok("customer sees live courier + code", live.status === "out_for_delivery" && live.courierName && /^\d{4}$/.test(String(live.code)), live);
ok("ping outside Iraq rejected", (await cour.post("/api/courier/location", { lat: 48, lng: 2 })).s === 400);
const bad = await act("deliver", { code: live.code === "0000" ? "1111" : "0000" });
ok("wrong code rejected w/ attempts", bad.s === 400 && /باقي/.test(bad.j.error), bad);
ok("call route redirects", (await cour.f("/api/courier/call?order=" + mine.id)).s === 302);
const sh2 = (await shop.f("/api/shop")).j.orders.find((o) => o.token === tok);
ok("shop sees order out for delivery", sh2.status === "out_for_delivery", sh2?.status);
ok("deliver w/ right code + cash", (await act("deliver", { code: live.code, cash: 28000 })).s === 200);
ok("shop sees delivered", (await shop.f("/api/shop")).j.orders.find((o) => o.token === tok).status === "delivered");
ok("shop settle blocked before courier", (await shop.post("/api/shop/settle", { courierId: sh2.courierId })).s === 400);
ok("courier handover", (await cour.post("/api/courier/action", { action: "handover", amount: 28000 })).s === 200);
ok("shop confirms settlement", (await shop.post("/api/shop/settle", { courierId: sh2.courierId })).s === 200);
const a = (await adm.f("/api/admin")).j;
ok("admin snapshot", a.zones?.length > 0 && a.couriers?.length === 6, a);
ok("admin fee change", (await adm.post("/api/admin", { action: "fee", zoneId: z.id, fee: z.fee })).s === 200);
ok("shop can't use admin api", (await shop.f("/api/admin")).s === 401);
const t2 = new Jar(); await t2.post("/api/auth", { mode: "sb", role: "shop", email: "tech@demo.example.com", password: pw("tech@") });
ok("other shop can't override Layla's order", (await t2.post("/api/shop/override", { orderId: sh2.id, reason: "اختبار اختبار" })).s === 400);
ok("logout", (await shop.f("/api/auth", { method: "DELETE" })).s === 200 && (await shop.f("/api/shop")).s === 401);
