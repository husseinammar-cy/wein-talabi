"use client";
import { useEffect, useRef, useState } from "react";

export type Mode = "live" | "polling" | "offline";
/**
 * Realtime with graceful degradation:
 *   SSE push (demo) / Supabase Realtime (production, see lib/realtime.ts)  →  polling when the link is weak.
 */
export function useLive<T>(streamUrl: string | null, pollUrl: string | null, pollMs = 4000, initial: T | null = null) {
  const [data, setData] = useState<T | null>(initial);
  const [mode, setMode] = useState<Mode>("live");
  const [error, setError] = useState<number | null>(null);
  const lastMsg = useRef(Date.now());
  useEffect(() => {
    if (!streamUrl || !pollUrl) return;
    let es: EventSource | null = null, poll: ReturnType<typeof setInterval> | null = null, dead = false;
    const doPoll = async () => {
      try {
        const r = await fetch(pollUrl, { cache: "no-store" });
        if (!r.ok) { setError(r.status); return; }
        setData(await r.json()); setMode("polling"); setError(null); lastMsg.current = Date.now();
      } catch { setMode("offline"); }
    };
    const startPoll = () => { if (!poll) { doPoll(); poll = setInterval(doPoll, pollMs); } };
    const stopPoll = () => { if (poll) { clearInterval(poll); poll = null; } };
    const connect = () => {
      if (dead || typeof EventSource === "undefined") return startPoll();
      es = new EventSource(streamUrl);
      es.onmessage = (e) => { lastMsg.current = Date.now(); stopPoll(); setMode("live"); setError(null); try { setData(JSON.parse(e.data)); } catch {} };
      es.onerror = () => { es?.close(); es = null; startPoll(); setTimeout(connect, 10_000); };
    };
    connect();
    // stalled stream (weak 3G) → poll as well
    const watchdog = setInterval(() => { if (Date.now() - lastMsg.current > 9000) startPoll(); }, 3000);
    const online = () => doPoll();
    window.addEventListener("online", online);
    return () => { dead = true; es?.close(); stopPoll(); clearInterval(watchdog); window.removeEventListener("online", online); };
  }, [streamUrl, pollUrl, pollMs]);
  return { data, mode, error };
}
