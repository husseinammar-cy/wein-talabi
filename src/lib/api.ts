import { cookies, headers } from "next/headers";
import { NextResponse } from "next/server";
import { rateLimit, sessionOf } from "./store";
import { getSess, type Sess } from "./sb-session";

export const json = (d: unknown, status = 200) => NextResponse.json(d, { status, headers: { "cache-control": "no-store" } });
export const bad = (msg: string, status = 400) => json({ error: msg }, status);

export async function ip(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for") ?? "local").split(",")[0].trim();
}
export async function limited(bucket: string, max = 60): Promise<boolean> {
  return !rateLimit(`${bucket}:${await ip()}`, max);
}
export async function session(role: "shop" | "courier" | "admin") {
  const sid = (await cookies()).get("wt_session")?.value;
  const s = sessionOf(sid);
  return s && s.role === role ? s : null;
}
export const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
export const num = (v: unknown, min = 0, max = 1e9) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : null; };
export const inIraq = (lat: number, lng: number) => lat > 29 && lat < 38 && lng > 38 && lng < 49;

/** Real Supabase session (preferred when signed in) or the in-memory demo session. */
export type Actor = { kind: "sb"; s: Sess } | { kind: "demo"; id: string };
export async function actor(role: "shop" | "courier" | "admin"): Promise<Actor | null> {
  const s = await getSess(role).catch(() => null);
  if (s) return { kind: "sb", s };
  const d = await session(role);
  return d ? { kind: "demo", id: d.id } : null;
}
