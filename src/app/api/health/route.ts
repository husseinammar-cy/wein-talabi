import { jobsEnabled } from "@/lib/jobs";
import { sbAuthEnabled } from "@/lib/sb-session";
import { getSender } from "@/lib/sms";
export const dynamic = "force-dynamic";
// Safe to expose: only booleans, no values. Use after deploying to confirm the environment is wired.
export async function GET() {
  return Response.json({ ok: true, supabase: sbAuthEnabled, jobs: jobsEnabled, sms: getSender()?.name ?? "none", cron: (process.env.CRON_SECRET ?? "").length >= 16,
    storageCleanup: !!process.env.SUPABASE_SERVICE_ROLE_KEY, baseUrl: !!process.env.PUBLIC_BASE_URL && !process.env.PUBLIC_BASE_URL.includes("localhost") });
}
