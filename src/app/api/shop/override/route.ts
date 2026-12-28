import { actor, bad, json, str } from "@/lib/api";
import { audit, S } from "@/lib/store";
import * as sb from "@/lib/sb-backend";
// Shop override of the handover code: requires a logged reason.
export async function POST(req: Request) {
  const a = await actor("shop"); if (!a) return bad("unauthorized", 401);
  const b = await req.json().catch(() => ({}));
  const reason = str(b.reason, 200);
  if (a.kind === "sb") { const r = await sb.shopOverride(a.s, str(b.orderId, 40), reason).catch((e) => ({ ok: false as const, error: sb.sbMsg(e) })); return r.ok ? json({ ok: true }) : bad(r.error); }
  const o = S().orders.find((x) => x.id === b.orderId && x.shopId === a.id);
  if (!o) return bad("not found", 404);
  if (reason.length < 5) return bad("اكتب سبباً واضحاً (5 أحرف على الأقل)");
  if (!["out_for_delivery", "arriving"].includes(o.status)) return bad("الطلب ليس قيد التوصيل");
  o.allowOverride = true; o.overrideReason = reason;
  audit("shop:" + a.id, "override_code", o.id);
  return json({ ok: true });
}
