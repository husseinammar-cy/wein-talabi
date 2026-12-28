/**
 * Public tracking on REAL Supabase. Uses only the publishable (anon) key and SECURITY DEFINER RPCs
 * that take the unguessable token — anon has no table access (see migrations 0002–0005).
 */
import { computeEta } from "./eta";
import { distanceKm } from "./geo";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL, KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const sbEnabled = !!URL_ && !!KEY;

const ERR_AR: Record<string, string> = {
  cannot_confirm: "لا يمكن التأكيد الآن", cannot_reschedule: "لا يمكن إعادة الجدولة الآن", cannot_update: "لا يمكن تعديل الموقع الآن",
  bad_window: "وقت غير صالح", too_many: "محاولات كثيرة، انتظر قليلاً", outside_iraq: "الموقع خارج العراق",
};
export class RpcError extends Error {}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: "POST", cache: "no-store",
    headers: { apikey: KEY!, authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: JSON.stringify(args),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) { const m = String(j?.message ?? ""); throw new RpcError(ERR_AR[m] ?? "خطأ"); }
  return j as T;
}

type Raw = {
  ref: string; status: string; shop: string; items: { name: string; qty: number }[]; amount: number; fee: number; payment: string;
  eta_from?: string; eta_to?: string; window_from?: string; window_to?: string; fail_reason?: string;
  dest: { lat: number; lng: number; landmark: string }; courier_name?: string; courier?: { lat: number; lng: number }; stops_before: number; voice: boolean; code?: string;
  events: { status: string; ts: string; photo?: string; reason?: string }[];
};

/** Same shape the Tracker already consumes (see publicView in store.ts). */
export function toView(r: Raw) {
  const active = ["created", "confirmed", "picked_up", "at_hub", "out_for_delivery", "arriving"].includes(r.status);
  let etaFrom = r.eta_from, etaTo = r.eta_to;
  if (active && (!etaFrom || !etaTo)) {
    // Courier position is hidden until the order is live → assume a 3 km average leg before that.
    const d = r.courier && r.dest.lat != null ? distanceKm(r.courier, r.dest) : 3;
    const e = computeEta({ stopsBefore: r.stops_before, avgMinPerStop: 8, distanceKm: d, now: new Date() });
    etaFrom = e.from.toISOString(); etaTo = e.to.toISOString();
  }
  return {
    now: Date.now(), id: r.ref, status: r.status, shop: r.shop, items: r.items, amount: r.amount, fee: r.fee, total: r.amount + r.fee, payment: r.payment,
    etaFrom, etaTo, window: r.window_from && r.window_to ? { from: r.window_from, to: r.window_to } : undefined, failReason: r.fail_reason ?? undefined,
    dest: r.dest, voiceNote: r.voice, courierName: r.courier_name ?? undefined, courier: r.courier ?? undefined, route: undefined,
    stopsBefore: r.stops_before, code: r.code ?? undefined, events: r.events.map((e) => ({ ...e, photo: e.photo?.startsWith("/storage/") ? `${URL_}${e.photo}` : e.photo })),
  };
}

export const sbView = async (t: string) => { const r = await rpc<Raw | null>("get_public_order", { p_token: t }); return r ? toView(r) : null; };
export async function sbAct(t: string, b: Record<string, unknown>) {
  let r: Raw | null;
  if (b.action === "confirm") r = await rpc("customer_confirm", { p_token: t });
  else if (b.action === "reschedule") r = await rpc("customer_reschedule", { p_token: t, p_from: b.from, p_to: b.to });
  else if (b.action === "pin") r = await rpc("customer_update_pin", { p_token: t, p_lat: b.lat, p_lng: b.lng, p_landmark: b.landmark ?? "" });
  else throw new RpcError("unknown action");
  return r ? toView(r) : null;
}
export const sbCallTarget = (t: string) => rpc<string | null>("customer_call_target", { p_token: t });

export const sbVoiceSlot = (t: string, ext: string) => rpc<string | null>("customer_voice_slot", { p_token: t, p_ext: ext });
export const sbVoiceDone = async (t: string, path: string) => { const r = await rpc<Raw | null>("customer_voice_done", { p_token: t, p_path: path }); return r ? toView(r) : null; };
