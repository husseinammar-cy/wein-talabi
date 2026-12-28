import { actor, bad, inIraq, json, limited, num } from "@/lib/api";
import { S, wasRealGps } from "@/lib/store";
import * as sb from "@/lib/sb-backend";

// GPS is accepted ONLY while the courier has an order out for delivery.
export async function POST(req: Request) {
  const a = await actor("courier"); if (!a) return bad("unauthorized", 401);
  if (await limited("c-loc", 20)) return bad("rate", 429);
  const b = await req.json().catch(() => ({}));
  const lat = num(b.lat, -90, 90), lng = num(b.lng, -180, 180);
  if (lat == null || lng == null || !inIraq(lat, lng)) return bad("bad location");
  if (a.kind === "sb") return json(await sb.courierPing(a.s, lat, lng).catch(() => ({ stored: false })));
  const st = S();
  const active = st.orders.some((o) => o.courierId === a.id && (o.status === "out_for_delivery" || o.status === "arriving"));
  if (!active) return json({ stored: false });
  st.couriers.find((x) => x.id === a.id)!.pos = { lat, lng };
  wasRealGps(a.id);
  return json({ stored: true });
}
