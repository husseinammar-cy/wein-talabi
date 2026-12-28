import { actor, bad, json } from "@/lib/api";
import { courierSnapshot as demoSnap } from "@/lib/store";
import * as sb from "@/lib/sb-backend";
export async function GET() {
  const a = await actor("courier"); if (!a) return bad("unauthorized", 401);
  try { return json(a.kind === "sb" ? await sb.courierSnapshot(a.s) : demoSnap(a.id)); } catch (e) { return bad(sb.sbMsg(e), 500); }
}
