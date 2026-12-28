import { actor, bad, json, num, str } from "@/lib/api";
import * as sb from "@/lib/sb-backend";
import { adminSnapshot, audit, S } from "@/lib/store";
export async function GET() {
  const a = await actor("admin"); if (!a) return bad("unauthorized", 401);
  try { return json(a.kind === "sb" ? await sb.adminSnapshot(a.s) : adminSnapshot()); } catch (e) { return bad(sb.sbMsg(e), 500); }
}
export async function POST(req: Request) {
  const a = await actor("admin"); if (!a) return bad("unauthorized", 401);
  const b = await req.json().catch(() => ({}));
  if (a.kind === "sb") { try { await sb.adminAction(a.s, b); return json({ ok: true }); } catch (e) { return bad(sb.sbMsg(e)); } }
  const st = S();
  if (b.action === "fee") {
    const z = st.zones.find((x) => x.id === b.zoneId); const fee = num(b.fee, 0, 100_000);
    if (!z || fee == null) return bad("invalid");
    st.zones = st.zones.map((x) => (x.id === z.id ? { ...x, fee: Math.round(fee / 250) * 250 } : x));   // applies to NEW orders only
    return json({ ok: true });
  }
  if (b.action === "assign") {
    const o = st.orders.find((x) => x.id === str(b.orderId, 20)); const c = st.couriers.find((x) => x.id === b.courierId);
    if (!o || !c || ["out_for_delivery", "arriving", "delivered", "returned"].includes(o.status)) return bad("لا يمكن إعادة التعيين");
    const seqs = st.orders.filter((x) => x.courierId === c.id).map((x) => x.stopSeq);
    o.courierId = c.id; o.stopSeq = Math.max(0, ...seqs) + 1; audit("admin", "reassign", o.id);
    return json({ ok: true });
  }
  if (b.action === "zone") {
    const c = st.couriers.find((x) => x.id === b.courierId); const z = st.zones.find((x) => x.id === b.zoneId);
    if (!c || !z) return bad("invalid"); c.zoneId = z.id; return json({ ok: true });
  }
  return bad("unknown");
}
