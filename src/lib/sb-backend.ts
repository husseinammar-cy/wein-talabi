/** Snapshots + mutations for shop / courier / admin on REAL Supabase. Same JSON shapes as the demo store. */
import { computeEta } from "./eta";
import { distanceKm } from "./geo";
import { HUB } from "./demo-data";
import { patch, pg, publicUrl, rpc, SbError, storageSign, type Sess } from "./sb-session";

const bgDay = (d: number | string = Date.now()) => new Date((typeof d === "string" ? Date.parse(d) : d) + 3 * 3600_000).toISOString().slice(0, 10);
const ref = (id: string) => "WT-" + id.replace(/-/g, "").slice(0, 6).toUpperCase();
const QUEUE = ["created", "confirmed", "picked_up", "at_hub", "out_for_delivery", "arriving"];
const ERR: Record<string, string> = {
  bad_zone: "منطقة غير صالحة", outside_iraq: "الموقع خارج العراق", forbidden: "غير مصرّح",
  not_found: "الطلب غير موجود", reason_required: "اكتب سبباً واضحاً (5 أحرف على الأقل)", courier_not_confirmed: "المندوب لم يؤكد التسليم بعد",
  code_required: "رمز الاستلام مطلوب", bad_state: "حالة غير مناسبة", photo_required: "صورة الاستلام مطلوبة", locked: "الرمز مقفول بعد 5 محاولات. تواصل مع المتجر.",
  expired: "انتهت صلاحية الرمز", bad_reason: "سبب غير صالح", exists: "هذا الحساب موجود مسبقاً", bad_input: "تأكد من البيانات المُدخلة (الاسم، هاتف 07xxxxxxxxx، العنوان، المبلغ؛ وللموظف الجديد: كلمة مرور 10 أحرف للمتجر أو PIN من 6 أرقام للمندوب)", bad_photo: "الصورة غير صالحة أو لم تُرفع، أعد التصوير", bad_cash: "مبلغ غير صالح", bad_amount: "مبلغ غير صالح",
};
export const sbMsg = (e: unknown) => (e instanceof SbError ? ERR[e.message] ?? "خطأ" : "خطأ");
const res = (r: { ok?: boolean; error?: string; attempts_left?: number }) => {
  if (r.ok) return { ok: true as const };
  const m = r.error === "bad_code" ? `الرمز غير صحيح (باقي ${r.attempts_left ?? 0} محاولات)` : ERR[r.error ?? ""] ?? "خطأ";
  return { ok: false as const, error: m, status: r.error === "locked" ? 423 : 400 };
};

type Ev = { status: string; ts: string; photo_url?: string; reason?: string };
const mapEv = (e: Ev[]) => [...e].sort((a, b) => a.ts.localeCompare(b.ts)).map((x) => ({ status: x.status, ts: x.ts, photo: publicUrl(x.photo_url), reason: x.reason ?? undefined }));
const mins = (evs: Ev[]) => { const a = evs.find((e) => e.status === "out_for_delivery"), b = evs.find((e) => e.status === "delivered"); return a && b ? (Date.parse(b.ts) - Date.parse(a.ts)) / 60000 : null; };

/* ───────────────────────── shop ───────────────────────── */
export async function shopSnapshot(s: Sess) {
  const t = s.token, today = bgDay();
  const since = new Date(Date.now() - 8 * 86400_000).toISOString();
  const [rows, couriers, zones, locs, sett, shops] = await Promise.all([
    pg(t, `orders?select=id,courier_id,zone_id,status,items,amount,fee,address_text,landmark,dest_lat,dest_lng,tracking_token,created_at,delivery_date,cash_collected,allow_override,override_reason,customer_name,stop_seq,voice_note_url,customers(phone),order_events(status,ts,photo_url,reason)&created_at=gte.${since}&order=created_at.desc&limit=500`),
    pg(t, "couriers?select=id,name,zone_id"), pg(t, "zones?select=id,name,fee,avg_min_per_stop,center_lat,center_lng&order=name"),
    pg(t, "courier_locations?select=courier_id,lat,lng,ts&order=ts.desc&limit=300"),
    pg(t, `settlements?select=courier_id,cash_handed_over,courier_confirmed,shop_confirmed&day=eq.${today}`),
    pg(t, `shops?select=id,name&id=eq.${s.prof.shop_id}`),
  ]);
  const pos = new Map<string, { lat: number; lng: number }>();
  for (const l of locs) if (!pos.has(l.courier_id)) pos.set(l.courier_id, { lat: l.lat, lng: l.lng });
  const live = rows.filter((o: any) => QUEUE.includes(o.status));
  const ahead = live.length ? await rpc(t, "orders_ahead", { p_ids: live.map((o: any) => o.id) }) : {};
  const zmap = new Map<string, any>(zones.map((z: any) => [z.id, z]));
  const now = new Date();

  const orders = rows.map((o: any) => {
    const z = zmap.get(o.zone_id); const dest = { lat: o.dest_lat, lng: o.dest_lng };
    const from = pos.get(o.courier_id) ?? (z ? { lat: z.center_lat, lng: z.center_lng } : HUB);
    const eta = QUEUE.includes(o.status) && dest.lat != null
      ? computeEta({ stopsBefore: ahead[o.id] ?? 0, avgMinPerStop: Number(z?.avg_min_per_stop ?? 8), distanceKm: distanceKm(from, dest), now }) : null;
    const events = mapEv(o.order_events ?? []);
    return {
      id: o.id, ref: ref(o.id), customerName: o.customer_name ?? "—", phone: o.customers?.phone ?? "", address: o.address_text, landmark: o.landmark ?? "",
      zoneId: o.zone_id, courierId: o.courier_id, status: o.status, amount: o.amount, fee: o.fee, items: o.items, token: o.tracking_token,
      etaFrom: eta?.from.toISOString(), etaTo: eta?.to.toISOString(), dest, createdAt: o.created_at, events, delivery: o.delivery_date,
      failReason: [...events].reverse().find((e) => e.status === "failed")?.reason, cashCollected: o.cash_collected ?? undefined,
      voiceAudio: !!o.voice_note_url, allowOverride: o.allow_override, overrideReason: o.override_reason ?? undefined, _evraw: o.order_events ?? [],
    };
  });
  const todayO = orders.filter((o: any) => o.delivery === today);
  const del = todayO.filter((o: any) => o.status === "delivered");
  const bad = todayO.filter((o: any) => o.status === "failed" || o.status === "returned");
  const times = del.map((o: any) => mins(o._evraw)).filter((x: number | null): x is number => x != null);
  const collected = del.reduce((a: number, o: any) => a + (o.cashCollected ?? 0), 0);
  const handed = sett.reduce((a: number, x: any) => a + x.cash_handed_over, 0);
  const kpi = {
    total: todayO.length, out: todayO.filter((o: any) => o.status === "out_for_delivery" || o.status === "arriving").length, delivered: del.length, failed: bad.length,
    avgMin: times.length ? Math.round((times.reduce((a: number, b: number) => a + b, 0) / times.length) * 10) / 10 : 0,
    cashCollected: collected, cashHanded: Math.min(handed, collected), cashPending: Math.max(0, collected - handed),
    successRate: del.length + bad.length ? Math.round((del.length / (del.length + bad.length)) * 100) : 0,
  };
  const daily = [6, 5, 4, 3, 2, 1, 0].map((back) => {
    const day = bgDay(Date.now() - back * 86400_000); const os = orders.filter((o: any) => bgDay(o.createdAt) === day);
    const d = os.filter((o: any) => o.status === "delivered").length, f = os.filter((o: any) => o.status === "failed" || o.status === "returned").length;
    return { d: back === 0 ? "اليوم" : new Date(Date.now() - back * 86400_000).toLocaleDateString("ar-IQ", { weekday: "short", timeZone: "Asia/Baghdad" }), orders: os.length, delivered: d, rate: d + f ? Math.round((d / (d + f)) * 100) : 100 };
  });
  const zoneAvg = zones.map((z: any) => { const m = del.filter((o: any) => o.zoneId === z.id).map((o: any) => mins(o._evraw)).filter(Boolean) as number[]; return { zone: z.name, min: m.length ? Math.round(m.reduce((a, b) => a + b, 0) / m.length) : 0 }; });
  const settlements = couriers.map((c: any) => {
    const mine = del.filter((o: any) => o.courierId === c.id); if (!mine.length) return null;
    const col = mine.reduce((a: number, o: any) => a + (o.cashCollected ?? 0), 0); const r = sett.find((x: any) => x.courier_id === c.id);
    return { courierId: c.id, courier: c.name, day: today, delivered: mine.length, collected: col, handedOver: r?.cash_handed_over ?? 0, diff: col - (r?.cash_handed_over ?? 0), courierConfirmed: !!r?.courier_confirmed, shopConfirmed: !!r?.shop_confirmed };
  }).filter(Boolean);
  return {
    now: Date.now(), shop: { id: shops[0]?.id, name: shops[0]?.name ?? "" }, kpi,
    orders: orders.map(({ _evraw, delivery, ...o }: any) => o),
    couriers: couriers.filter((c: any) => pos.has(c.id)).map((c: any) => ({ id: c.id, name: c.name, pos: pos.get(c.id)!, zoneId: c.zone_id })),
    zones: zones.map((z: any) => ({ id: z.id, name: z.name, fee: z.fee })), zoneAvg, daily, settlements, outbox: [],
  };
}

export async function shopCreate(s: Sess, c: { customerName: string; phone: string; address: string; landmark: string; items: { name: string; qty: number }[]; amount: number; zoneId: string; lat?: number; lng?: number }) {
  return rpc(s.token, "shop_create_order", { p_name: c.customerName, p_phone: c.phone, p_address: c.address, p_landmark: c.landmark, p_items: c.items, p_amount: c.amount, p_zone: c.zoneId, p_lat: c.lat ?? null, p_lng: c.lng ?? null }) as Promise<{ id: string; token: string }>;
}
export const shopOverride = async (s: Sess, id: string, reason: string) => res(await rpc(s.token, "shop_allow_override", { p_order: id, p_reason: reason }));
export const shopSettle = async (s: Sess, courierId: string) => res(await rpc(s.token, "shop_confirm_settlement", { p_courier: courierId }));
export const shopReturned = async (s: Sess, id: string) => res(await rpc(s.token, "shop_mark_returned", { p_order: id }));

/* ───────────────────────── courier ───────────────────────── */
export async function courierSnapshot(s: Sess) {
  const t = s.token, today = bgDay();
  const [list, sett, me] = await Promise.all([rpc(t, "courier_orders"), pg(t, `settlements?select=cash_handed_over&day=eq.${today}`), pg(t, `couriers?select=id,name&id=eq.${s.prof.courier_id}`)]);
  const orders = list.map((o: any) => ({
    id: o.id, ref: o.ref, customerName: o.customer_name ?? "—", address: o.address, landmark: o.landmark ?? "", dest: { lat: o.lat, lng: o.lng }, status: o.status, items: o.items,
    amount: o.amount, fee: o.fee, total: o.amount + o.fee, stopSeq: o.stop_seq, allowOverride: o.allow_override, voiceAudio: !!o.voice, shop: o.shop, failReason: o.fail_reason ?? undefined,
    cashCollected: o.cash_collected ?? undefined, attemptsLeft: o.attempts_left, window: o.window_from ? { from: o.window_from, to: o.window_to } : undefined,
  }));
  return {
    now: Date.now(), courier: { id: me[0]?.id, name: me[0]?.name ?? "", pos: { lat: 0, lng: 0 } }, orders,
    cash: { collected: orders.reduce((a: number, o: any) => a + (o.status === "delivered" ? o.cashCollected ?? 0 : 0), 0), handedOver: sett.reduce((a: number, x: any) => a + x.cash_handed_over, 0) },
  };
}
export async function courierAction(s: Sess, b: Record<string, unknown>) {
  const a = String(b.action);
  if (a === "handover") return res(await rpc(s.token, "courier_handover", { p_amount: Number(b.amount) }));
  if (a === "cash") return { ok: true as const };
  return res(await rpc(s.token, "courier_action", { p_order: b.orderId, p_action: a, p_code: b.code ?? null, p_reason: b.reason ?? null, p_cash: b.cash != null ? Number(b.cash) : null, p_photo_path: typeof b.photoPath === "string" ? b.photoPath : null, p_lat: b.lat ?? null, p_lng: b.lng ?? null }));
}
export const courierPing = (s: Sess, lat: number, lng: number) => rpc(s.token, "courier_ping", { p_lat: lat, p_lng: lng }) as Promise<{ stored: boolean }>;
export const courierCall = (s: Sess, id: string) => rpc(s.token, "courier_call_target", { p_order: id }) as Promise<string | null>;

/* ───────────────────────── admin ───────────────────────── */
export async function adminSnapshot(s: Sess) {
  const t = s.token;
  const [zones, couriers, orders, audit, staff] = await Promise.all([
    pg(t, "zones?select=id,name,fee,avg_min_per_stop,center_lat,center_lng&order=name"), pg(t, "couriers?select=id,name,zone_id&order=name"),
    pg(t, `orders?select=id,status,zone_id,courier_id,customer_name,shops(name)&status=in.(${QUEUE.join(",")})&order=created_at.desc&limit=200`),
    pg(t, "audit_log?select=ts,actor_role,action,order_id&order=ts.desc&limit=30"),
    rpc(t, "admin_staff_list").catch(() => []),
  ]);
  return {
    now: Date.now(), zones: zones.map((z: any) => ({ id: z.id, name: z.name, fee: z.fee, avgMin: Number(z.avg_min_per_stop), center: { lat: z.center_lat, lng: z.center_lng } })), shops: [],
    couriers: couriers.map((c: any) => ({ id: c.id, name: c.name, zoneId: c.zone_id, pos: HUB, active: orders.filter((o: any) => o.courier_id === c.id && (o.status === "out_for_delivery" || o.status === "arriving")).length, queue: orders.filter((o: any) => o.courier_id === c.id).length })),
    orders: orders.map((o: any) => ({ id: o.id, ref: ref(o.id), customerName: o.customer_name ?? "—", zoneId: o.zone_id, courierId: o.courier_id, status: o.status, shop: o.shops?.name ?? "" })),
    staff, outbox: [], audit: audit.map((a: any) => ({ ts: a.ts, who: a.actor_role ?? "", action: a.action, orderId: a.order_id ? ref(a.order_id) : "" })), cfg: { moveSeconds: 0, autopilot: false },
  };
}
export async function adminAction(s: Sess, b: Record<string, any>) {
  const t = s.token;
  if (b.action === "fee") { const fee = Math.round(Number(b.fee) / 250) * 250; if (!(fee >= 0 && fee <= 100000)) throw new SbError("bad_amount"); await patch(t, `zones?id=eq.${b.zoneId}`, { fee }); return; }
  if (b.action === "zone") { await patch(t, `couriers?id=eq.${b.courierId}`, { zone_id: b.zoneId }); return; }
  if (b.action === "assign") {
    const m = await pg(t, `orders?select=stop_seq&courier_id=eq.${b.courierId}&order=stop_seq.desc&limit=1`);
    await patch(t, `orders?id=eq.${b.orderId}&status=in.(created,confirmed,picked_up,at_hub)`, { courier_id: b.courierId, stop_seq: (m[0]?.stop_seq ?? 0) + 1 });
    return;
  }
  const need = (r: { ok?: boolean; error?: string }) => { if (!r?.ok) throw new SbError(r?.error ?? "error"); };
  if (b.action === "staffCreate") { need(await rpc(t, "admin_create_staff", { p_role: b.role, p_login: String(b.login ?? ""), p_secret: String(b.secret ?? ""), p_name: String(b.name ?? ""), p_zone: b.role === "courier" ? b.zoneId || null : null })); return; }
  if (b.action === "staffReset") { need(await rpc(t, "admin_reset_secret", { p_user: b.userId, p_secret: String(b.secret ?? "") })); return; }
  if (b.action === "staffActive") { need(await rpc(t, "admin_set_active", { p_user: b.userId, p_active: !!b.active })); return; }
  throw new SbError("unknown");
}

/** Signed URL (2 min) for the customer's voice note — only the order's own shop/courier pass the storage policy. */
export async function voiceUrl(s: Sess, orderId: string): Promise<string | null> {
  const r = await pg(s.token, `orders?select=voice_note_url&id=eq.${encodeURIComponent(orderId)}`).catch(() => []);
  const p = r[0]?.voice_note_url as string | undefined;
  return p ? storageSign(s.token, "voice", p) : null;
}
