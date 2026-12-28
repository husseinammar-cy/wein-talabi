/** Background jobs. They talk to Supabase with the shared JOB_SECRET (RPCs guarded in 0009) — no service-role key needed,
 *  except to delete Storage objects, which only runs when SUPABASE_SERVICE_ROLE_KEY is set. */
import { FAIL_AR } from "./types";
import { getSender, toE164 } from "./sms";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL, KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, SECRET = process.env.JOB_SECRET;
export const jobsEnabled = !!URL_ && !!KEY && !!SECRET;
const base = () => (process.env.PUBLIC_BASE_URL || "http://localhost:3000").replace(/\/$/, "");

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", cache: "no-store", headers: { apikey: KEY!, authorization: `Bearer ${KEY}`, "content-type": "application/json" }, body: JSON.stringify({ p_secret: SECRET, ...args }) });
  if (!r.ok) throw new Error(`${fn} ${r.status}`);
  const t = await r.text(); return (t ? JSON.parse(t) : null) as T;
}

type Claimed = { id: number; trigger: string; phone: string; token: string; name: string | null; shop: string; fail_reason: string | null };
export const messageFor = (n: Pick<Claimed, "trigger" | "token" | "name" | "shop" | "fail_reason">): string | null => {
  const link = `${base()}/t/${n.token}`, hi = n.name ? `هلا ${n.name}، ` : "";
  switch (n.trigger) {
    case "created": return `${hi}طلبك من ${n.shop} بالطريق. أكّد موقعك وتابعه من هنا: ${link}`;
    case "picked_up": return `📦 المندوب استلم طلبك من ${n.shop}. ${link}`;
    case "out_for_delivery": return `🛵 طلبك طلع للتوصيل! تابع المندوب مباشرة: ${link}`;
    case "three_away": return `⏳ بقي بين المندوب وبينك 3 طلبات فقط. جهّز نفسك. ${link}`;
    case "arriving": return `📍 المندوب وصل تقريباً. جهّز المبلغ ورمز الاستلام. ${link}`;
    case "delivered": return `🎉 تم تسليم طلبك من ${n.shop}. شكراً لثقتك!`;
    case "failed": return `⚠️ ما تمكّن المندوب من التسليم${n.fail_reason ? ` (${FAIL_AR[n.fail_reason] ?? n.fail_reason})` : ""}. تقدر تعيد الجدولة: ${link}`;
    case "rescheduled": return `🗓️ تمت إعادة جدولة طلبك. ${link}`;
    default: return null;
  }
};

/** Send pending customer notifications. With SMS_PROVIDER=none nothing is claimed (messages wait, then expire after 1 day). */
export async function dispatchNotifications(limit = 20) {
  const sender = getSender();
  if (!jobsEnabled || !sender) return { sent: 0, failed: 0, skipped: true as const };
  const batch = await rpc<Claimed[]>("job_notifications_claim", { p_limit: limit });
  let sent = 0, failed = 0;
  for (const n of batch) {
    const text = messageFor(n);
    try {
      if (!text) throw new Error("no template");
      await sender.send(toE164(n.phone), text); sent++;
      await rpc("job_notification_done", { p_id: n.id, p_ok: true });
    } catch (e) {
      failed++;
      await rpc("job_notification_done", { p_id: n.id, p_ok: false, p_error: String((e as Error).message ?? e) }).catch(() => {});
    }
  }
  return { sent, failed, skipped: false as const };
}

/** Nightly retention: scrub rows (also scheduled in-DB via pg_cron) and delete the queued Storage files. */
export async function runRetention() {
  if (!jobsEnabled) return { purged: 0, files: 0, filesSkipped: true };
  const purged = await rpc<number>("job_purge", {});
  const svc = process.env.SUPABASE_SERVICE_ROLE_KEY; let files = 0;
  if (!svc) return { purged, files, filesSkipped: true };
  const q = await rpc<{ bucket: string; path: string }[]>("job_files_claim", { p_limit: 200 });
  for (const bucket of ["voice", "proofs"]) {
    const paths = q.filter((x) => x.bucket === bucket).map((x) => x.path); if (!paths.length) continue;
    const r = await fetch(`${URL_}/storage/v1/object/${bucket}`, { method: "DELETE", headers: { apikey: svc, authorization: `Bearer ${svc}`, "content-type": "application/json" }, body: JSON.stringify({ prefixes: paths }) });
    if (r.ok) { await rpc("job_files_done", { p_bucket: bucket, p_paths: paths }); files += paths.length; }
  }
  return { purged, files, filesSkipped: false };
}

/** Fire-and-forget right after a request (so customers get messages within seconds, not at the next cron tick). */
import { after } from "next/server";
export const kick = () => { if (jobsEnabled && getSender()) after(() => dispatchNotifications().then(() => undefined, () => undefined)); };
