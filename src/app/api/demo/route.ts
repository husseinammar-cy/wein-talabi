import { bad, json, session, str } from "@/lib/api";
import { createOrder, resetDemo, S } from "@/lib/store";

export async function GET() {
  const st = S();
  const orders = st.orders;
  const feat = orders.find((o) => o.tag === "featured");
  const fresh = orders.find((o) => o.tag === "fresh");
  return json({
    featured: feat && { id: feat.id, token: feat.token, status: feat.status },
    fresh: fresh && { id: fresh.id, token: fresh.token, status: fresh.status },
    shops: st.shops.map((s) => ({ id: s.id, name: s.name, pin: s.pin })),
    couriers: st.couriers.map((c) => ({ phone: c.phone, name: c.name, pin: c.pin })),
    cfg: st.cfg, counts: { shops: st.shops.length, couriers: st.couriers.length, orders: orders.length },
    outbox: st.outbox.slice(0, 15),
  });
}
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const st = S();
  switch (str(b.action, 20)) {
    case "reset": resetDemo(); break;
    case "autopilot": st.cfg.autopilot = !!b.value; break;
    case "speed": st.cfg.moveSeconds = [20, 60, 120].includes(b.value) ? b.value : 60; break;
    case "new": {
      const o = createOrder("s-layla", { customerName: "ياسمين التميمي", phone: "07751234567", address: "الكرادة - محلة 905 زقاق 12 دار 7", landmark: "قرب ساحة كهرمانة", items: [{ name: "عباية سوداء", qty: 1 }], amount: 35000, zoneId: "z-karrada" });
      o.manual = !b.auto;
      return json({ token: o.token });
    }
    default: return bad("unknown");
  }
  return json({ ok: true });
}
