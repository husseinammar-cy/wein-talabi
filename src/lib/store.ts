/**
 * Demo data layer + courier simulator (in-memory, server-side singleton).
 * In production the same operations are backed by Supabase (see supabase/migrations).
 * Every function here mirrors a table/RPC in the SQL schema.
 */
import { createHash, randomBytes } from "crypto";
import { along, distanceKm, makeRoute, type LatLng } from "./geo";
import { computeEta } from "./eta";
import { COURIER_NAMES, FIRST, HUB, LANDMARKS, LAST, SHOPS, SHOP_ITEMS, ZONES } from "./demo-data";
import { makeOutbox, sendTelegram, TRIGGER_TEXT } from "./notify";
import { FAIL_REASONS, type Courier, type Order, type OrderEvent, type Outbox, type Settlement, type Shop, type Status, type Zone } from "./types";

type Session = { role: "shop" | "courier" | "admin"; id: string };
type State = {
  zones: Zone[]; shops: Shop[]; couriers: Courier[]; orders: Order[]; settlements: Settlement[];
  outbox: Outbox[]; audit: { ts: string; who: string; action: string; orderId: string }[];
  sessions: Map<string, Session>; last: number; seq: number;
  cfg: { moveSeconds: number; autopilot: boolean };
  realUntil: Map<string, number>;
  rate: Map<string, number[]>;
};

const G = globalThis as unknown as { __wt?: State; __wtTimer?: NodeJS.Timeout };

const rnd = (n: number) => Math.floor(Math.random() * n);
const pick = <T,>(a: T[]) => a[rnd(a.length)];
const today = () => new Date().toISOString().slice(0, 10);
const sha = (code: string, id: string) => createHash("sha256").update(code + id).digest("hex");
const iso = (ms: number) => new Date(ms).toISOString();
const jitter = (p: LatLng, k = 0.01): LatLng => ({ lat: p.lat + (Math.random() - 0.5) * k, lng: p.lng + (Math.random() - 0.5) * k });

export function S(): State {
  if (!G.__wt) { G.__wt = seed(); startTimer(); }
  return G.__wt;
}
function startTimer() {
  if (G.__wtTimer) return;
  G.__wtTimer = setInterval(() => { try { advance(); } catch {} }, 1000);
  G.__wtTimer.unref?.();
}
export function resetDemo() { G.__wt = seed(); return G.__wt; }

/* ───────────────────────── seed ───────────────────────── */
function seed(): State {
  const st: State = {
    zones: ZONES, shops: SHOPS.map((s) => ({ ...s })), couriers: [], orders: [], settlements: [], outbox: [], audit: [],
    sessions: new Map(), last: Date.now(), seq: 1000, cfg: { moveSeconds: 60, autopilot: true },
    realUntil: new Map(), rate: new Map(),
  };
  st.couriers = ZONES.map((z, i) => ({
    id: `c-${i + 1}`, name: COURIER_NAMES[i], phone: `0770000000${i + 1}`, pin: "1234", zoneId: z.id, pos: jitter(HUB, 0.02),
  }));
  const now = Date.now();
  for (let i = 0; i < 40; i++) {
    const ci = i % 6, k = Math.floor(i / 6);
    const shop = st.shops[(i + k) % 2];
    const zone = ZONES[ci];
    const o = mkOrder(st, shop, zone, st.couriers[ci].id, k);
    const ago = (m: number) => now - m * 60_000;
    const base = 150 - k * 12;     // earlier queue positions are older
    const evs: Status[] = ["created", "confirmed", "picked_up", "at_hub", "out_for_delivery", "arriving", "delivered"];
    const upTo = (s: Status) => evs.slice(0, evs.indexOf(s) + 1);
    const fill = (list: Status[], start: number, step: number, last?: Status) => {
      list.forEach((s, j) => addEv(o, s, s === "created" ? "shop:" + shop.id : s === "confirmed" ? "customer" : "courier:" + o.courierId, ago(start - j * step), s === "picked_up" || s === "delivered" ? { photo: `/api/photo/${s}?o=${o.id}` } : {}));
      if (last) o.status = last;
    };
    if (k === 0 || (k === 1 && ci !== 3)) {
      fill(upTo("delivered"), base, 14, "delivered"); o.status = "delivered"; o.cashCollected = o.amount + o.fee;
    } else if (k === 1) {
      fill(upTo("arriving"), base, 14);
      addEv(o, "failed", "courier:" + o.courierId, ago(40), { reason: "no_answer" }); o.status = "failed"; o.failReason = "no_answer";
    } else if (k === 2) { fill(upTo("out_for_delivery"), 60, 10); o.status = "out_for_delivery"; o.route = makeRoute(st.couriers[ci].pos, o.dest); o.progress = 0.15 + Math.random() * 0.4; st.couriers[ci].pos = along(o.route, o.progress); }
    else if (k === 3) { fill(upTo("at_hub"), 50, 8); o.status = "at_hub"; }
    else if (k === 4) { fill(upTo("picked_up"), 40, 8); o.status = "picked_up"; }
    else if (k === 5) { fill(upTo("confirmed"), 25, 6); o.status = "confirmed"; }
    else { fill(["created"], 8, 1); o.status = "created"; }
    st.orders.push(o);
  }
  // Featured, clearly-labelled demo orders (courier c-1 = حسن)
  const feat = st.orders.find((o) => o.courierId === "c-1" && o.status === "out_for_delivery")!;
  feat.customerName = "زينب الكعبي"; feat.manual = false; feat.tag = "featured";
  const fresh = st.orders.find((o) => o.courierId === "c-1" && o.status === "created")!;
  fresh.customerName = "علي الجبوري"; fresh.manual = true; fresh.tag = "fresh";     // presenter taps «أكد طلبك»
  recompute(st);
  // seed settlements: one clean, one with a gap
  const day = today();
  for (const c of st.couriers) for (const sh of st.shops) {
    const cash = st.orders.filter((o) => o.courierId === c.id && o.shopId === sh.id && o.status === "delivered").reduce((s, o) => s + (o.cashCollected ?? 0), 0);
    if (!cash) continue;
    const gap = c.id === "c-2" ? 5000 : 0;
    st.settlements.push({ shopId: sh.id, courierId: c.id, day, handedOver: cash - gap, courierConfirmed: c.id !== "c-3", shopConfirmed: false });
  }
  return st;
}

function mkOrder(st: State, shop: Shop, zone: Zone, courierId: string, stopSeq: number): Order {
  const id = `WT-${++st.seq}`;
  const pool = [...SHOP_ITEMS[shop.id]].sort(() => Math.random() - 0.5).slice(0, 1 + rnd(2));
  const items = pool.map((it) => ({ name: it.name, qty: 1 + rnd(2), price: it.price }));
  const amount = items.reduce((s, i) => s + i.price * i.qty, 0);
  const code = String(1000 + rnd(9000));
  return {
    id, shopId: shop.id, courierId, zoneId: zone.id,
    customerName: `${pick(FIRST)} ${pick(LAST)}`, phone: `0775${String(1000000 + rnd(8999999))}`,
    address: `${zone.name} - محلة ${100 + rnd(900)} زقاق ${1 + rnd(40)} دار ${1 + rnd(60)}`, landmark: pick(LANDMARKS[zone.id]),
    dest: jitter(zone.center, 0.02), items: items.map(({ name, qty }) => ({ name, qty })), amount, fee: zone.fee, payment: "cod",
    status: "created", token: randomBytes(24).toString("hex"),
    code, codeHash: sha(code, id), codeAttempts: 0, codeExpiresAt: Date.now() + 12 * 3600_000, allowOverride: Math.random() < 0.15,
    stopSeq, createdAt: new Date().toISOString(), deliveryDate: today(), events: [],
  };
}
function addEv(o: Order, status: Status, actor: string, ts: number, x: Partial<OrderEvent> = {}) {
  o.events.push({ status, actor, ts: iso(ts), ...x });
}

/* ───────────────────────── status machine ───────────────────────── */
export function setStatus(o: Order, status: Status, actor: string, x: Partial<OrderEvent> = {}) {
  const st = S();
  o.status = status;
  o.events.push({ status, actor, ts: iso(Date.now()), ...x });
  if (status === "failed" && x.reason) o.failReason = x.reason;
  notify(st, o, status);
  recompute(st);
}
function notify(st: State, o: Order, trig: Status | "three_away") {
  const f = TRIGGER_TEXT[trig];
  if (!f) return;
  const text = f(o);
  st.outbox.unshift(makeOutbox(o, trig, text));
  st.outbox.length = Math.min(st.outbox.length, 200);
  const c = st.couriers.find((x) => x.id === o.courierId);
  void sendTelegram(c?.telegramChatId, text);          // optional real delivery when TELEGRAM_BOT_TOKEN is set
}

const QUEUE: Status[] = ["confirmed", "picked_up", "at_hub", "out_for_delivery", "arriving"];
export function stopsBefore(st: State, o: Order): number {
  return st.orders.filter((x) => x.courierId === o.courierId && x.deliveryDate === o.deliveryDate && x.stopSeq < o.stopSeq && QUEUE.includes(x.status)).length;
}
function recompute(st: State) {
  const now = new Date();
  for (const o of st.orders) {
    if (!QUEUE.includes(o.status) && o.status !== "created") { o.etaFrom = o.etaTo = undefined; continue; }
    const c = st.couriers.find((x) => x.id === o.courierId)!;
    const z = st.zones.find((x) => x.id === o.zoneId)!;
    const sb = stopsBefore(st, o);
    const r = computeEta({ stopsBefore: sb, avgMinPerStop: z.avgMin, distanceKm: distanceKm(c.pos, o.dest), now });
    o.etaFrom = r.from.toISOString(); o.etaTo = r.to.toISOString();
    if (sb <= 3 && !o.notified3 && ["picked_up", "at_hub", "out_for_delivery"].includes(o.status) && sb > 0) { o.notified3 = true; notify(st, o, "three_away"); }
  }
}

/* ───────────────────────── simulator ───────────────────────── */
export function advance() {
  const st = S();
  const now = Date.now();
  let dt = (now - st.last) / 1000;
  st.last = now;
  if (dt <= 0) return;
  dt = Math.min(dt, 90);
  for (let t = 0; t < Math.ceil(dt); t++) step(st, Math.min(1, dt - t), now);
  recompute(st);
}
function step(st: State, dt: number, now: number) {
  if (!st.cfg.autopilot) return;
  for (const o of st.orders) if (o.status === "created" && !o.manual && Math.random() < 0.01 * dt) setStatus(o, "confirmed", "customer");
  for (const c of st.couriers) {
    if ((st.realUntil.get(c.id) ?? 0) > now) continue;            // a real phone is reporting GPS: don't fake it
    const q = st.orders.filter((o) => o.courierId === c.id && o.deliveryDate === today()).sort((a, b) => a.stopSeq - b.stopSeq);
    const act = q.find((o) => o.status === "out_for_delivery" || o.status === "arriving");
    if (act) {
      if (!act.route) { act.route = makeRoute(c.pos, act.dest); act.progress = 0; }
      if (act.holdUntil) { if (now >= act.holdUntil) finish(st, act, c); continue; }
      act.progress = Math.min(1, (act.progress ?? 0) + dt / st.cfg.moveSeconds);
      c.pos = along(act.route, act.progress);
      if (act.progress >= 0.82 && act.status === "out_for_delivery") setStatus(act, "arriving", "system");
      if (act.progress >= 1) act.holdUntil = now + 6000;
      continue;
    }
    const pending = q.some((o) => ["created", "confirmed", "picked_up", "at_hub"].includes(o.status));
    if (!pending && st.orders.length < 160 && Math.random() < 0.06 * dt) { spawn(st, c); continue; }   // keep the demo alive: new orders keep arriving
    const nxt = q.find((o) => ["confirmed", "picked_up", "at_hub"].includes(o.status));
    if (nxt) {
      if (!nxt.holdUntil) nxt.holdUntil = now + 4000 + rnd(3000);
      if (now >= nxt.holdUntil) {
        nxt.holdUntil = undefined;
        const a = "courier:" + c.id;
        if (nxt.status === "confirmed") setStatus(nxt, "picked_up", a, { photo: `/api/photo/picked_up?o=${nxt.id}` });
        else if (nxt.status === "picked_up") setStatus(nxt, "at_hub", a);
        else { nxt.route = makeRoute(c.pos, nxt.dest); nxt.progress = 0; setStatus(nxt, "out_for_delivery", a); }
      }
    } else {
      c.pos = { lat: c.pos.lat + (HUB.lat - c.pos.lat) * 0.03, lng: c.pos.lng + (HUB.lng - c.pos.lng) * 0.03 };
    }
  }
}
function spawn(st: State, c: Courier) {
  const zone = st.zones.find((z) => z.id === c.zoneId)!;
  const seqs = st.orders.filter((o) => o.courierId === c.id).map((o) => o.stopSeq);
  const o = mkOrder(st, pick(st.shops), zone, c.id, Math.max(0, ...seqs) + 1);
  o.events.push({ status: "created", actor: "shop:" + o.shopId, ts: iso(Date.now()) });
  st.orders.push(o);
}
function finish(st: State, o: Order, c: Courier) {
  o.holdUntil = undefined; o.route = undefined;
  if (Math.random() < 0.88) {
    o.cashCollected = o.amount + o.fee;
    setStatus(o, "delivered", "courier:" + c.id, { photo: `/api/photo/delivered?o=${o.id}`, lat: c.pos.lat, lng: c.pos.lng });
  } else {
    setStatus(o, "failed", "courier:" + c.id, { reason: pick([...FAIL_REASONS]) });
  }
}

/* ───────────────────────── auth ───────────────────────── */
export function login(role: Session["role"], idOrPhone: string, pin: string): string | null {
  const st = S();
  let id: string | undefined;
  if (role === "shop") { const s = st.shops.find((x) => x.id === idOrPhone && x.pin === pin); id = s?.id; }
  if (role === "courier") { const c = st.couriers.find((x) => x.phone === idOrPhone && x.pin === pin); id = c?.id; }
  if (role === "admin") id = pin === "0000" ? "company" : undefined;
  if (!id) return null;
  const sid = randomBytes(24).toString("hex");
  st.sessions.set(sid, { role, id });
  return sid;
}
export const sessionOf = (sid?: string) => (sid ? S().sessions.get(sid) : undefined);

/** Sliding-window rate limit (per key). In production: Upstash/Vercel Firewall + DB function. */
export function rateLimit(key: string, max = 60, windowMs = 60_000): boolean {
  const st = S();
  const now = Date.now();
  const arr = (st.rate.get(key) ?? []).filter((t) => now - t < windowMs);
  arr.push(now); st.rate.set(key, arr);
  if (st.rate.size > 5000) st.rate.clear();
  return arr.length <= max;
}

/* ───────────────────────── views (minimum fields per role) ───────────────────────── */
export const byToken = (t: string) => (/^[0-9a-f]{48}$/.test(t) ? S().orders.find((o) => o.token === t) : undefined);

export function publicView(o: Order) {
  const st = S();
  const c = st.couriers.find((x) => x.id === o.courierId)!;
  const shop = st.shops.find((x) => x.id === o.shopId)!;
  const live = o.status === "out_for_delivery" || o.status === "arriving";
  return {
    now: Date.now(), status: o.status, shop: shop.name, items: o.items, amount: o.amount, fee: o.fee, total: o.amount + o.fee,
    payment: o.payment, etaFrom: o.etaFrom, etaTo: o.etaTo, window: o.window, failReason: o.failReason,
    dest: { ...o.dest, landmark: o.landmark }, voiceNote: !!o.voiceNote,
    courierName: live ? c.name : undefined,
    courier: live ? c.pos : undefined,                                 // ← only while out for delivery
    route: live ? o.route : undefined,
    stopsBefore: stopsBefore(st, o),
    code: live ? o.code : undefined,
    events: o.events.map(({ status, ts, photo, reason }) => ({ status, ts, photo, reason })),
    id: o.id,
  };
}

export function shopSnapshot(shopId: string) {
  const st = S();
  const orders = st.orders.filter((o) => o.shopId === shopId).map((o) => ({
    id: o.id, ref: o.id, customerName: o.customerName, phone: o.phone, address: o.address, landmark: o.landmark, zoneId: o.zoneId, courierId: o.courierId,
    status: o.status, amount: o.amount, fee: o.fee, items: o.items, token: o.token, etaFrom: o.etaFrom, etaTo: o.etaTo, dest: o.dest,
    createdAt: o.createdAt, events: o.events, failReason: o.failReason, cashCollected: o.cashCollected, allowOverride: o.allowOverride, overrideReason: o.overrideReason,
  }));
  const couriers = st.couriers.filter((c) => orders.some((o) => o.courierId === c.id)).map((c) => ({ id: c.id, name: c.name, pos: c.pos, zoneId: c.zoneId }));
  const del = orders.filter((o) => o.status === "delivered");
  const times = del.map((o) => {
    const a = o.events.find((e) => e.status === "out_for_delivery"), b = o.events.find((e) => e.status === "delivered");
    return a && b ? (Date.parse(b.ts) - Date.parse(a.ts)) / 60000 : null;
  }).filter((x): x is number => x != null);
  const collected = del.reduce((s, o) => s + (o.cashCollected ?? 0), 0);
  const handed = st.settlements.filter((x) => x.shopId === shopId).reduce((s, x) => s + x.handedOver, 0);
  const kpi = {
    total: orders.length, out: orders.filter((o) => o.status === "out_for_delivery" || o.status === "arriving").length,
    delivered: del.length, failed: orders.filter((o) => o.status === "failed" || o.status === "returned").length,
    avgMin: times.length ? Math.round((times.reduce((a, b) => a + b, 0) / times.length) * 10) / 10 : 0,
    cashCollected: collected, cashHanded: Math.min(handed, collected), cashPending: Math.max(0, collected - handed),
    successRate: orders.length ? Math.round((del.length / Math.max(1, del.length + orders.filter((o) => o.status === "failed" || o.status === "returned").length)) * 100) : 0,
  };
  const zoneAvg = st.zones.map((z) => {
    const t = del.filter((o) => o.zoneId === z.id).map((o) => {
      const a = o.events.find((e) => e.status === "out_for_delivery"), b = o.events.find((e) => e.status === "delivered");
      return a && b ? (Date.parse(b.ts) - Date.parse(a.ts)) / 60000 : 0;
    }).filter(Boolean);
    return { zone: z.name, min: t.length ? Math.round(t.reduce((a, b) => a + b, 0) / t.length) : 0 };
  });
  const settlements = settlementRows(st, shopId);
  const seedN = shopId.length;
  const daily = [6, 5, 4, 3, 2, 1].map((back, i) => { const total = 18 + ((i * 7 + seedN * 3) % 11); const okN = total - ((i + seedN) % 4) - 1; return { d: new Date(Date.now() - back * 86400_000).toLocaleDateString("ar-IQ", { weekday: "short", timeZone: "Asia/Baghdad" }), orders: total, delivered: okN, rate: Math.round((okN / total) * 100) }; }).concat([{ d: "اليوم", orders: orders.length, delivered: del.length, rate: kpi.successRate }]);
  const shop = st.shops.find((s) => s.id === shopId)!;
  return { now: Date.now(), shop: { id: shop.id, name: shop.name }, kpi, orders, couriers, zones: st.zones.map(({ id, name, fee }) => ({ id, name, fee })), zoneAvg, daily, settlements, outbox: st.outbox.filter((m) => orders.some((o) => o.id === m.orderId)).slice(0, 20) };
}

export function settlementRows(st: State, shopId: string) {
  const day = today();
  const out: { courierId: string; courier: string; day: string; delivered: number; collected: number; handedOver: number; diff: number; courierConfirmed: boolean; shopConfirmed: boolean }[] = [];
  for (const c of st.couriers) {
    const del = st.orders.filter((o) => o.shopId === shopId && o.courierId === c.id && o.status === "delivered");
    if (!del.length) continue;
    const collected = del.reduce((s, o) => s + (o.cashCollected ?? 0), 0);
    const s = st.settlements.find((x) => x.shopId === shopId && x.courierId === c.id && x.day === day);
    out.push({ courierId: c.id, courier: c.name, day, delivered: del.length, collected, handedOver: s?.handedOver ?? 0, diff: collected - (s?.handedOver ?? 0), courierConfirmed: !!s?.courierConfirmed, shopConfirmed: !!s?.shopConfirmed });
  }
  return out;
}

export function courierSnapshot(courierId: string) {
  const st = S();
  const c = st.couriers.find((x) => x.id === courierId)!;
  const list = st.orders.filter((o) => o.courierId === courierId && o.deliveryDate === today()).sort((a, b) => a.stopSeq - b.stopSeq).map((o) => ({
    // customer phone intentionally absent
    id: o.id, ref: o.id, customerName: o.customerName, address: o.address, landmark: o.landmark, dest: o.dest, status: o.status,
    items: o.items, amount: o.amount, fee: o.fee, total: o.amount + o.fee, stopSeq: o.stopSeq, allowOverride: o.allowOverride,
    shop: st.shops.find((s) => s.id === o.shopId)!.name, failReason: o.failReason, cashCollected: o.cashCollected, attemptsLeft: Math.max(0, 5 - o.codeAttempts),
    window: o.window,
  }));
  const handed = st.settlements.filter((s) => s.courierId === courierId);
  const collected = list.reduce((s, o) => s + (o.cashCollected ?? 0), 0);
  return { now: Date.now(), courier: { id: c.id, name: c.name, pos: c.pos }, orders: list, cash: { collected, handedOver: handed.reduce((s, x) => s + x.handedOver, 0) } };
}

export function adminSnapshot() {
  const st = S();
  return {
    now: Date.now(), zones: st.zones, shops: st.shops.map(({ id, name }) => ({ id, name })),
    couriers: st.couriers.map((c) => ({ id: c.id, name: c.name, zoneId: c.zoneId, pos: c.pos, active: st.orders.filter((o) => o.courierId === c.id && (o.status === "out_for_delivery" || o.status === "arriving")).length, queue: st.orders.filter((o) => o.courierId === c.id && QUEUE.includes(o.status)).length })),
    orders: st.orders.filter((o) => QUEUE.includes(o.status) || o.status === "created").map((o) => ({ id: o.id, ref: o.id, customerName: o.customerName, zoneId: o.zoneId, courierId: o.courierId, status: o.status, shop: st.shops.find((x) => x.id === o.shopId)!.name })), outbox: st.outbox.slice(0, 15), audit: st.audit.slice(0, 30), cfg: st.cfg,
  };
}

export const audit = (who: string, action: string, orderId: string) => {
  const st = S(); const dup = st.audit.find((a) => a.who === who && a.action === action && a.orderId === orderId); if (dup && Date.now() - Date.parse(dup.ts) < 300_000) return; st.audit.unshift({ ts: new Date().toISOString(), who, action, orderId }); st.audit.length = Math.min(st.audit.length, 200);
};

/* ───────────────────────── mutations ───────────────────────── */
export function createOrder(shopId: string, d: { customerName: string; phone: string; address: string; landmark: string; items: { name: string; qty: number }[]; amount: number; zoneId: string; lat?: number; lng?: number; mapsLink?: string }) {
  const st = S();
  const shop = st.shops.find((s) => s.id === shopId)!;
  const zone = st.zones.find((z) => z.id === d.zoneId) ?? st.zones[0];
  // pick the courier of that zone with the shortest queue
  const cands = st.couriers.filter((c) => c.zoneId === zone.id);
  const courier = (cands.length ? cands : st.couriers).sort((a, b) => st.orders.filter((o) => o.courierId === a.id && QUEUE.includes(o.status)).length - st.orders.filter((o) => o.courierId === b.id && QUEUE.includes(o.status)).length)[0];
  const seqs = st.orders.filter((o) => o.courierId === courier.id).map((o) => o.stopSeq);
  const o = mkOrder(st, shop, zone, courier.id, (seqs.length ? Math.max(...seqs) : 0) + 1);
  const ll = d.mapsLink ? parseLatLng(d.mapsLink) : d.lat != null && d.lng != null ? { lat: d.lat, lng: d.lng } : null;
  Object.assign(o, { customerName: d.customerName, phone: d.phone, address: d.address, landmark: d.landmark, items: d.items, amount: d.amount, fee: zone.fee, dest: ll ?? jitter(zone.center, 0.02) });
  o.events.push({ status: "created", actor: "shop:" + shopId, ts: iso(Date.now()) });
  st.orders.push(o); recompute(st);
  return o;
}
export function parseLatLng(s: string): LatLng | null {
  const m = s.match(/(-?\d{1,2}\.\d+)[,\s/@]+(-?\d{1,3}\.\d+)/);
  if (!m) return null;
  const lat = +m[1], lng = +m[2];
  return lat > 29 && lat < 38 && lng > 38 && lng < 49 ? { lat, lng } : null;     // Iraq bounding box
}

export function verifyCode(o: Order, code: string): "ok" | "bad" | "locked" | "expired" {
  if (o.codeAttempts >= 5) return "locked";
  if (Date.now() > o.codeExpiresAt) return "expired";
  if (sha(code, o.id) === o.codeHash) return "ok";
  o.codeAttempts++;
  return o.codeAttempts >= 5 ? "locked" : "bad";
}
export const wasRealGps = (courierId: string) => S().realUntil.set(courierId, Date.now() + 30_000);
