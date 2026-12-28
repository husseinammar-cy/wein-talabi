"use client";
/**
 * PRODUCTION realtime (when NEXT_PUBLIC_SUPABASE_URL is set): subscribe to Postgres changes for ONE order.
 * RLS applies to Realtime, so the public page uses a short-lived signed channel or polls get_public_order(token);
 * dashboards subscribe directly with the user's JWT. The UI hook (useLive) falls back to polling automatically.
 */
import { createClient } from "@supabase/supabase-js";

export function subscribeOrder(orderId: string, onChange: () => void) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return () => {};
  const sb = createClient(url, key);
  const ch = sb.channel(`order:${orderId}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "orders", filter: `id=eq.${orderId}` }, onChange)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "order_events", filter: `order_id=eq.${orderId}` }, onChange)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "courier_locations", filter: `order_id=eq.${orderId}` }, onChange)
    .subscribe();
  return () => { sb.removeChannel(ch); };
}
