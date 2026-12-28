// Storage checks (photos + voice) against a RUNNING app. Needs demo-logins.local.md and K=<publishable key>.
import fs from "fs";
const md = fs.readFileSync("demo-logins.local.md", "utf8");
const pw = (k) => md.split("\n").find((l) => l.includes(k)).split("|")[3].trim();
const B = "http://localhost:3000";
class Jar { c = {}; async f(p, o = {}) { const r = await fetch(B + p, { ...o, redirect: "manual", headers: { "content-type": "application/json", cookie: Object.entries(this.c).map(([k, v]) => k + "=" + v).join("; "), ...(o.headers || {}) } });
  for (const s of r.headers.getSetCookie()) { const [kv] = s.split(";"); const i = kv.indexOf("="); const k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0|expires=Thu, 01 Jan 1970/i.test(s)) delete this.c[k]; else this.c[k] = v; }
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, j }; }
  post(p, b) { return this.f(p, { method: "POST", body: JSON.stringify(b) }); } }
const ok = (n, c, x = "") => console.log((c ? "PASS " : "FAIL ") + n + (c ? "" : " → " + JSON.stringify(x).slice(0, 200)));

const JPG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
const raw = async (j, p, body, ct) => { const r = await fetch(B + p, { method: "POST", body, headers: { "content-type": ct, cookie: Object.entries(j.c).map(([k, v]) => k + "=" + v).join("; ") } }); const t = await r.text(); let x; try { x = JSON.parse(t); } catch { x = t; } return { s: r.status, j: x }; };
const shop = new Jar(), cour = new Jar(), cour2 = new Jar(), other = new Jar(), anon = new Jar();
await shop.post("/api/auth", { mode: "sb", role: "shop", email: "layla@demo.example.com", password: pw("layla@") });
await other.post("/api/auth", { mode: "sb", role: "shop", email: "tech@demo.example.com", password: pw("tech@") });
await cour.post("/api/auth", { mode: "sb", role: "courier", phone: "07700000001", pin: pw("07700000001") });
await cour2.post("/api/auth", { mode: "sb", role: "courier", phone: "07700000002", pin: pw("07700000002") });
const snap = (await shop.f("/api/shop")).j; const z = snap.zones[0];
const cr = await shop.post("/api/shop/orders", { customerName: "اختبار صور", phone: "07822223333", address: "المنصور", landmark: "x", items: [{ name: "a", qty: 1 }], amount: 10000, zoneId: z.id });
const tok = cr.j.token;
await anon.post("/api/track/" + tok, { action: "confirm" });
const list = (await cour.f("/api/courier")).j.orders.filter((o) => o.customerName === "اختبار صور" && o.status === "confirmed");
const mine = list.pop(); ok("order reached courier 1", !!mine);
const oid = mine.id;
ok("anon cannot upload proof", (await raw(anon, `/api/courier/upload?order=${oid}&kind=pickup`, JPG, "image/jpeg")).s === 401);
ok("other courier cannot upload for this order", (await raw(cour2, `/api/courier/upload?order=${oid}&kind=pickup`, JPG, "image/jpeg")).s === 403);
const up = await raw(cour, `/api/courier/upload?order=${oid}&kind=pickup`, JPG, "image/jpeg");
ok("courier uploads pickup photo", up.s === 200 && up.j.path?.startsWith(oid + "/pickup-"), up);
const up2 = await raw(cour, `/api/courier/upload?order=${oid}&kind=pickup`, Buffer.from("<?php evil ?>"), "text/html");
ok("non-image upload rejected", up2.s !== 200, up2);
const other_path = "00000000-0000-0000-0000-000000000000/pickup-0123456789abcdef.jpg";
ok("fake photo path rejected", (await cour.post("/api/courier/action", { orderId: oid, action: "pickup", photoPath: other_path })).s === 400);
ok("pickup w/ uploaded photo", (await cour.post("/api/courier/action", { orderId: oid, action: "pickup", photoPath: up.j.path })).s === 200);
const view = (await anon.f("/api/track/" + tok)).j;
const ph = view.events.find((e) => e.status === "picked_up")?.photo;
ok("customer view has photo URL", /^https:\/\/.+\/storage\/v1\/object\/public\/proofs\//.test(ph), ph);
const img = await fetch(ph); ok("photo is served", img.status === 200 && img.headers.get("content-type") === "image/jpeg", img.status);
const lst = await fetch(ph.replace(/\/object\/public\/proofs\/.*/, "/object/list/proofs"), { method: "POST", headers: { apikey: process.env.K, authorization: "Bearer " + process.env.K, "content-type": "application/json" }, body: JSON.stringify({ prefix: "", limit: 5 }) });
const lj = await lst.json(); ok("bucket cannot be listed by anon", Array.isArray(lj) ? lj.length === 0 : true, lj);
// voice
const v1 = await raw(anon, `/api/track/${tok}/voice`, Buffer.from("GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAH", "base64"), "audio/webm");
ok("customer uploads voice note", v1.s === 200, v1);
ok("bad mime voice rejected", (await raw(anon, `/api/track/${tok}/voice`, Buffer.from("x"), "text/html")).s === 400);
ok("bad token voice rejected", (await raw(anon, `/api/track/${"0".repeat(48)}/voice`, Buffer.from("xx"), "audio/webm")).s >= 400);
ok("shop view says voice", (await shop.f("/api/shop")).j.orders.find((o) => o.id === oid)?.voiceAudio === true);
ok("courier view says voice", (await cour.f("/api/courier")).j.orders.find((o) => o.id === oid)?.voiceAudio === true);
for (const [n, j, p] of [["shop", shop, "/api/shop/voice"], ["courier", cour, "/api/courier/voice"]]) {
  const r = await j.f(`${p}?order=${oid}`); ok(n + " gets signed redirect", r.s === 302, r.s);
  const loc = await fetch(B + `${p}?order=${oid}`, { redirect: "manual", headers: { cookie: Object.entries(j.c).map(([k, v]) => k + "=" + v).join("; ") } });
  const a = await fetch(loc.headers.get("location")); ok(n + " can play it", a.status === 200, a.status);
}
ok("other shop denied voice", (await other.f(`/api/shop/voice?order=${oid}`)).s === 404);
ok("other courier denied voice", (await cour2.f(`/api/courier/voice?order=${oid}`)).s === 404);
ok("anon denied voice", (await anon.f(`/api/shop/voice?order=${oid}`)).s === 404);
