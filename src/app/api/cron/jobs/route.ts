import { timingSafeEqual } from "crypto";
import { dispatchNotifications, runRetention } from "@/lib/jobs";

export const dynamic = "force-dynamic";
const eq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Vercel Cron calls this with "Authorization: Bearer $CRON_SECRET". ?job=notify|retention|all (default all).
export async function GET(req: Request) {
  const sec = process.env.CRON_SECRET ?? "";
  if (sec.length < 16 || !eq(req.headers.get("authorization") ?? "", `Bearer ${sec}`)) return new Response("forbidden", { status: 403 });
  const job = new URL(req.url).searchParams.get("job") ?? "all";
  const out: Record<string, unknown> = {};
  try {
    if (job === "notify" || job === "all") out.notify = await dispatchNotifications(50);
    if (job === "retention" || job === "all") out.retention = await runRetention();
  } catch (e) { return Response.json({ error: String((e as Error).message) }, { status: 500 }); }
  return Response.json(out);
}
