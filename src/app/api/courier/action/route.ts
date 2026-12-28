import { actor, bad, json, limited, num, str } from "@/lib/api";
import * as sb from "@/lib/sb-backend";
import { kick } from "@/lib/jobs";
import { FAIL_REASONS } from "@/lib/types";
import { audit, S, setStatus, verifyCode, wasRealGps } from "@/lib/store";

const FLOW: Record<string, { from: string[]; to: any }> = {
  pickup: { from: ["confirmed"], to: "picked_up" },
  hub: { from: ["picked_up"], to: "at_hub" },
  start: { from: ["at_hub", "picked_up"], to: "out_for_delivery" },
  arrive: { from: ["out_for_delivery"], to: "arriving" },
};

export async function POST(req: Request) {
  const A = await actor("courier"); if (!A) return bad("unauthorized", 401);
  if (await limited("c-act", 90)) return bad("rate", 429);
  const b = await req.json().catch(() => ({}));
  if (A.kind === "sb") {
    const r = await sb.courierAction(A.s, b).catch((e) => ({ ok: false as const, error: sb.sbMsg(e), status: 400 }));
    if (r.ok) kick();
    return r.ok ? json({ ok: true }) : bad(r.error, r.status);
  }
  const s = { id: A.id };
  const st = S();
  const o = st.orders.find((x) => x.id === b.orderId && x.courierId === s.id);
  if (!o) return bad("not found", 404);
  const who = "courier:" + s.id;
  const lat = num(b.lat, -90, 90) ?? undefined, lng = num(b.lng, -180, 180) ?? undefined;
  const a = str(b.action, 20);

  if (FLOW[a]) {
    if (!FLOW[a].from.includes(o.status)) return bad("حالة غير مناسبة");
    if (a === "pickup" && b.photo !== true) return bad("صورة الاستلام مطلوبة");
    if (a === "start") { o.route = undefined; o.progress = 0; }
    setStatus(o, FLOW[a].to, who, { photo: a === "pickup" ? `/api/photo/picked_up?o=${o.id}` : undefined, lat, lng });
    return json({ ok: true });
  }
  if (a === "deliver") {
    if (!["out_for_delivery", "arriving"].includes(o.status)) return bad("الطلب ليس قيد التوصيل");
    const code = str(b.code, 4);
    if (code) {
      const r = verifyCode(o, code);
      if (r === "locked") return bad("الرمز مقفول بعد 5 محاولات. تواصل مع المتجر.", 423);
      if (r === "expired") return bad("انتهت صلاحية الرمز");
      if (r === "bad") return bad(`الرمز غير صحيح (باقي ${5 - o.codeAttempts} محاولات)`);
    } else if (o.allowOverride && b.photo === true && lat != null && lng != null) {
      audit(who, "deliver_override", o.id);
    } else return bad("رمز الاستلام مطلوب");
    o.cashCollected = num(b.cash, 0, 50_000_000) ?? o.amount + o.fee;
    setStatus(o, "delivered", who, { photo: `/api/photo/delivered?o=${o.id}`, lat, lng });
    return json({ ok: true });
  }
  if (a === "fail") {
    const reason = str(b.reason, 20);
    if (!(FAIL_REASONS as readonly string[]).includes(reason)) return bad("سبب غير صالح");
    if (!["out_for_delivery", "arriving"].includes(o.status)) return bad("الطلب ليس قيد التوصيل");
    setStatus(o, "failed", who, { reason, lat, lng });
    return json({ ok: true });
  }
  if (a === "cash") {
    const amt = num(b.amount, 0, 50_000_000);
    if (amt == null || o.status !== "delivered") return bad("غير صالح");
    o.cashCollected = amt;
    return json({ ok: true });
  }
  if (a === "handover") {                       // courier hands the day's cash to the shop (recorded, not held)
    const day = new Date().toISOString().slice(0, 10);
    const amt = num(b.amount, 0, 500_000_000);
    if (amt == null) return bad("مبلغ غير صالح");
    for (const shop of st.shops) {
      const due = st.orders.filter((x) => x.courierId === s.id && x.shopId === shop.id && x.status === "delivered").reduce((t, x) => t + (x.cashCollected ?? 0), 0);
      if (!due) continue;
      let r = st.settlements.find((q) => q.shopId === shop.id && q.courierId === s.id && q.day === day);
      if (!r) { r = { shopId: shop.id, courierId: s.id, day, handedOver: 0, courierConfirmed: false, shopConfirmed: false }; st.settlements.push(r); }
      r.handedOver = Math.min(due, amt) ; r.courierConfirmed = true; r.shopConfirmed = false;
    }
    return json({ ok: true });
  }
  return bad("unknown action");
}
