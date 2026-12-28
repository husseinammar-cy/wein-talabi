import { NextResponse } from "next/server";
import { actor } from "@/lib/api";
import { audit, S } from "@/lib/store";
import * as sb from "@/lib/sb-backend";
// Customer phone never reaches the courier's screen: the button hits this route, which 302s to tel:.
export async function GET(req: Request) {
  const a = await actor("courier"); if (!a) return new NextResponse("unauthorized", { status: 401 });
  const id = new URL(req.url).searchParams.get("order") ?? "";
  let phone: string | null | undefined;
  if (a.kind === "sb") phone = await sb.courierCall(a.s, id).catch(() => null);
  else {
    const o = S().orders.find((x) => x.id === id && x.courierId === a.id && ["out_for_delivery", "arriving"].includes(x.status));
    phone = o?.phone; if (o) audit("courier:" + a.id, "call_customer", o.id);
  }
  if (!phone) return new NextResponse("غير متاح", { status: 403 });
  return new NextResponse(null, { status: 302, headers: { location: `tel:${phone}`, "cache-control": "no-store" } });
}
