import { NextResponse } from "next/server";
import { actor } from "@/lib/api";
import { voiceUrl } from "@/lib/sb-backend";

// Redirects to a 2-minute signed URL of the customer's voice note (the storage policy checks this user owns the order).
export async function GET(req: Request) {
  const a = await actor("courier"); if (!a || a.kind !== "sb") return new NextResponse("unavailable", { status: 404 });
  const u = await voiceUrl(a.s, new URL(req.url).searchParams.get("order") ?? "");
  if (!u) return new NextResponse("not found", { status: 404 });
  return new NextResponse(null, { status: 302, headers: { location: u, "cache-control": "no-store" } });
}
