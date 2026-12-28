// Server-Sent Events: pushes a fresh snapshot whenever it changes (no page refresh).
// Clients fall back to polling /api/... when this connection is weak (see useLive).
import { byToken, courierSnapshot, adminSnapshot, publicView, shopSnapshot } from "@/lib/store";
import { actor } from "@/lib/api";
import { sbEnabled, sbView } from "@/lib/supabase-public";
import * as sb from "@/lib/sb-backend";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const kind = u.searchParams.get("kind");
  let get: (() => unknown | Promise<unknown>) | null = null;
  let every = 1200, endAt = Infinity;
  if (kind === "track") {
    const o = byToken(u.searchParams.get("token") ?? "");
    if (o) get = () => publicView(o);
    else if (sbEnabled) { const t = u.searchParams.get("token") ?? ""; get = () => sbView(t); every = 3000; }
  } else if (kind === "shop" || kind === "courier" || kind === "admin") {
    const a = await actor(kind);
    if (a?.kind === "demo") get = () => (kind === "shop" ? shopSnapshot(a.id) : kind === "courier" ? courierSnapshot(a.id) : adminSnapshot());
    if (a?.kind === "sb") {
      const s = a.s; every = 2000; endAt = s.exp * 1000 - 20_000;     // close before the JWT expires; EventSource reconnects and the route refreshes it
      get = () => (kind === "shop" ? sb.shopSnapshot(s) : kind === "courier" ? sb.courierSnapshot(s) : sb.adminSnapshot(s));
    }
  }
  if (!get) return new Response("forbidden", { status: 403 });

  const enc = new TextEncoder();
  let timer: ReturnType<typeof setInterval>;
  const stream = new ReadableStream({
    start(c) {
      let last = "", busy = false;
      const push = async () => {
        if (busy) return; busy = true;
        try {
          if (Date.now() > endAt) { clearInterval(timer); c.close(); return; }
          const snap = await get!();
          const d = JSON.stringify(snap, (k, v) => (k === "now" ? undefined : v));
          if (d !== last) { last = d; c.enqueue(enc.encode(`data: ${JSON.stringify(snap)}\n\n`)); }
          else c.enqueue(enc.encode(`: ping\n\n`));
        } catch { /* closed or transient error */ } finally { busy = false; }
      };
      push(); timer = setInterval(push, every);
      req.signal.addEventListener("abort", () => { clearInterval(timer); try { c.close(); } catch {} });
    },
    cancel() { clearInterval(timer); },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store, no-transform", connection: "keep-alive" } });
}
