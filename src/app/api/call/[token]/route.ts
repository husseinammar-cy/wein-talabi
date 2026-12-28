// The courier number is never rendered: the page links here and we 302 to tel:.
import { NextResponse } from "next/server";
import { audit, byToken, S } from "@/lib/store";
import { sbCallTarget, sbEnabled } from "@/lib/supabase-public";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const o = byToken(token);
  if (!o && sbEnabled) {
    const p = await sbCallTarget(token).catch(() => null);
    return p ? new NextResponse(null, { status: 302, headers: { location: `tel:${p}`, "cache-control": "no-store" } }) : new NextResponse("غير متاح", { status: 403 });
  }
  if (!o || !["out_for_delivery", "arriving"].includes(o.status)) return new NextResponse("غير متاح", { status: 403 });
  const c = S().couriers.find((x) => x.id === o.courierId)!;
  audit("customer", "call_courier", o.id);
  return new NextResponse(null, { status: 302, headers: { location: `tel:${c.phone}`, "cache-control": "no-store" } });
}
