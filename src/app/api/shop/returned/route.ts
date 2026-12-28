import { actor, bad, json } from "@/lib/api";
import { S, setStatus } from "@/lib/store";
import * as sb from "@/lib/sb-backend";
export async function POST(req: Request) {
  const a = await actor("shop"); if (!a) return bad("unauthorized", 401);
  const b = await req.json().catch(() => ({}));
  if (a.kind === "sb") { const r = await sb.shopReturned(a.s, String(b.orderId)).catch((e) => ({ ok: false as const, error: sb.sbMsg(e) })); return r.ok ? json({ ok: true }) : bad(r.error, 404); }
  const o = S().orders.find((x) => x.id === b.orderId && x.shopId === a.id);
  if (!o || o.status !== "failed") return bad("not found", 404);
  setStatus(o, "returned", "shop:" + a.id, { reason: "returned_to_shop", photo: `/api/photo/picked_up?o=${o.id}` });
  return json({ ok: true });
}
