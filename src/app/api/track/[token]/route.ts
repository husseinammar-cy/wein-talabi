import { bad, inIraq, json, limited, num, str } from "@/lib/api";
import { audit, byToken, publicView, setStatus } from "@/lib/store";
import { RpcError, sbAct, sbEnabled, sbView } from "@/lib/supabase-public";

export async function GET(_: Request, { params }: { params: Promise<{ token: string }> }) {
  if (await limited("track", 120)) return bad("rate", 429);
  const { token } = await params;
  const o = byToken(token);
  if (!o && sbEnabled) { const v = await sbView(token).catch(() => null); return v ? json(v) : bad("not found", 404); }
  if (!o) return bad("not found", 404);
  audit("public", "view_customer", o.id);
  return json(publicView(o));
}

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (await limited("track-act", 20)) return bad("rate", 429);
  const { token } = await params;
  const o = byToken(token);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return bad("bad json"); }

  if (!o) {
    if (!sbEnabled) return bad("not found", 404);
    try { const v = await sbAct(token, b); return v ? json(v) : bad("not found", 404); } catch (e) { return bad(e instanceof RpcError ? e.message : "خطأ"); }
  }
  switch (b.action) {
    case "confirm":
      if (o.status !== "created") return bad("لا يمكن التأكيد الآن");
      setStatus(o, "confirmed", "customer");
      break;
    case "reschedule": {
      if (["out_for_delivery", "arriving", "delivered", "returned"].includes(o.status)) return bad("لا يمكن إعادة الجدولة الآن");
      const from = Date.parse(str(b.from, 40)), to = Date.parse(str(b.to, 40));
      if (!from || !to || to <= from || to - from > 8 * 3600_000 || from < Date.now() - 60_000 || from > Date.now() + 7 * 86400_000) return bad("وقت غير صالح");
      o.window = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
      o.deliveryDate = new Date(from).toISOString().slice(0, 10);
      setStatus(o, "rescheduled", "customer", { reason: "customer_window" });
      break;
    }
    case "pin": {
      if (["out_for_delivery", "arriving", "delivered", "returned"].includes(o.status)) return bad("لا يمكن تعديل الموقع الآن");
      const lat = num(b.lat, -90, 90), lng = num(b.lng, -180, 180);
      if (lat == null || lng == null || !inIraq(lat, lng)) return bad("الموقع خارج العراق");
      o.dest = { lat, lng };
      o.landmark = str(b.landmark, 160) || o.landmark;
      if (b.voiceNote === true) o.voiceNote = true;
      audit("customer", "update_pin", o.id);
      break;
    }
    default: return bad("unknown action");
  }
  return json(publicView(o));
}
