import { actor, bad, json } from "@/lib/api";
import { S } from "@/lib/store";
import * as sb from "@/lib/sb-backend";
// Records only — the platform never holds money. Both sides must confirm each handover.
export async function POST(req: Request) {
  const a = await actor("shop"); if (!a) return bad("unauthorized", 401);
  const b = await req.json().catch(() => ({}));
  if (a.kind === "sb") { const r = await sb.shopSettle(a.s, String(b.courierId)).catch((e) => ({ ok: false as const, error: sb.sbMsg(e) })); return r.ok ? json({ ok: true }) : bad(r.error); }
  const st = S(); const day = new Date().toISOString().slice(0, 10);
  const x = st.settlements.find((r) => r.shopId === a.id && r.courierId === b.courierId && r.day === day);
  if (!x) return bad("لا توجد تسوية", 404);
  if (!x.courierConfirmed) return bad("المندوب لم يؤكد التسليم بعد");
  x.shopConfirmed = true;
  return json({ ok: true });
}
