import { json } from "@/lib/api";
import { sbAuthEnabled } from "@/lib/sb-session";
export async function GET() { return json({ supabase: sbAuthEnabled }); }
