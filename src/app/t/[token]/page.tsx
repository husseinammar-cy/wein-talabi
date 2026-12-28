import Tracker from "@/components/Tracker";
import { byToken, publicView } from "@/lib/store";
import { sbEnabled, sbView } from "@/lib/supabase-public";
export const dynamic = "force-dynamic";
export const metadata = { title: "تتبّع طلبك — وين طلبي؟" };
// Server-render the first state so status + ETA paint with the HTML (fast on 3G); JS then takes over live.
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const o = byToken(token);
  const v = o ? publicView(o) : sbEnabled ? await sbView(token).catch(() => null) : null;
  return <Tracker token={token} initial={v ? (JSON.parse(JSON.stringify(v)) as never) : null} />;
}
