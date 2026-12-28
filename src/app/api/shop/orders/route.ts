import { actor, bad, json, num, str } from "@/lib/api";
import { createOrder, parseLatLng, S } from "@/lib/store";
import * as sb from "@/lib/sb-backend";
import { kick } from "@/lib/jobs";

function clean(r: any, zoneOk: (id: string) => boolean, fallbackZone: string) {
  const phone = str(r.phone, 20).replace(/[\s-]/g, "");
  const name = str(r.customerName, 80), address = str(r.address, 200);
  const amount = num(r.amount, 0, 50_000_000);
  if (!name || !/^(07\d{9}|\+9647\d{9})$/.test(phone) || !address || amount == null) return null;
  const items = Array.isArray(r.items) ? r.items.slice(0, 20).map((i: any) => ({ name: str(i.name, 60), qty: num(i.qty, 1, 99) ?? 1 })).filter((i: any) => i.name) : [];
  return {
    customerName: name, phone: phone.startsWith("+964") ? "0" + phone.slice(4) : phone, address, landmark: str(r.landmark, 160),
    items: items.length ? items : [{ name: "طلب", qty: 1 }], amount, zoneId: zoneOk(r.zoneId) ? r.zoneId : fallbackZone, mapsLink: str(r.mapsLink, 300) || undefined,
  };
}

export async function POST(req: Request) {
  const a = await actor("shop"); if (!a) return bad("unauthorized", 401);
  const b = await req.json().catch(() => null);
  if (!b) return bad("bad json");
  const rows: any[] = Array.isArray(b.rows) ? b.rows.slice(0, 500) : [b];
  let ok = 0; const errors: number[] = []; let last = "";

  if (a.kind === "sb") {
    const zones: { id: string }[] = (await sb.shopSnapshot(a.s).catch(() => null))?.zones ?? [];
    const ids = zones.map((z) => z.id);
    for (let i = 0; i < rows.length; i++) {
      const c = clean(rows[i], (id) => ids.includes(id), ids[0]); if (!c || !ids.length) { errors.push(i + 1); continue; }
      const ll = c.mapsLink ? parseLatLng(c.mapsLink) : null;
      try { last = (await sb.shopCreate(a.s, { ...c, lat: ll?.lat, lng: ll?.lng })).token; ok++; } catch { errors.push(i + 1); }
    }
  } else {
    const zones = S().zones.map((z) => z.id);
    rows.forEach((r, i) => { const c = clean(r, (id) => zones.includes(id), zones[0]); if (!c) { errors.push(i + 1); return; } last = createOrder(a.id, c).token; ok++; });
  }
  if (a.kind === "sb" && ok) kick();
  if (!ok) return bad(rows.length > 1 ? `لا توجد صفوف صالحة (أخطاء في الأسطر: ${errors.slice(0, 10).join("، ")})` : "تأكد من الاسم ورقم الهاتف (07xxxxxxxxx) والعنوان والمبلغ");
  return json({ created: ok, errors, token: last });
}
