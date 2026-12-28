/**
 * Supabase Auth session (server side). The browser never sees the JWT: it lives in httpOnly cookies and every
 * query runs AS THE SIGNED-IN USER, so Row Level Security is the real access control.
 */
import { cookies } from "next/headers";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL, KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
export const sbAuthEnabled = !!URL_ && !!KEY;

export type Role = "shop" | "courier" | "admin";
export const ROLE_DB: Record<Role, string> = { shop: "shop_owner", courier: "courier", admin: "company_admin" };
export type Prof = { uid: string; role: string; company_id: string | null; shop_id: string | null; courier_id: string | null };
export type Sess = { token: string; exp: number; prof: Prof };

const jwt = (t: string): { exp: number; sub: string } => { try { return JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString()); } catch { return { exp: 0, sub: "" }; } };
const opts = (maxAge: number) => ({ httpOnly: true, sameSite: "lax" as const, path: "/", maxAge, secure: process.env.NODE_ENV === "production" });

export const courierEmail = (phone: string) => `${phone}@courier.example.com`;

async function gotrue(path: string, body: object) {
  const r = await fetch(`${URL_}/auth/v1/${path}`, { method: "POST", cache: "no-store", headers: { apikey: KEY!, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, status: r.status, j: await r.json().catch(() => ({})) };
}

async function setTokens(access: string, refresh: string) {
  try { const c = await cookies(); c.set("wt_sb", access, opts(60 * 60 * 24 * 7)); c.set("wt_sbr", refresh, opts(60 * 60 * 24 * 7)); } catch { /* read-only context */ }
}

export async function sbSignIn(role: Role, email: string, password: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await gotrue("token?grant_type=password", { email, password });
  if (!r.ok || !r.j.access_token) return { ok: false, error: "بيانات غير صحيحة" };
  const token: string = r.j.access_token, uid = jwt(token).sub;
  const pr = await fetch(`${URL_}/rest/v1/profiles?select=user_id,role,company_id,shop_id,courier_id&user_id=eq.${uid}`, { headers: { apikey: KEY!, authorization: `Bearer ${token}` }, cache: "no-store" });
  const rows = pr.ok ? await pr.json() : [];
  const p = rows[0];
  if (!p || p.role !== ROLE_DB[role]) return { ok: false, error: "هذا الحساب ليس من نوع " + ({ shop: "متجر", courier: "مندوب", admin: "إدارة" } as const)[role] };
  const prof: Prof = { uid, role: p.role, company_id: p.company_id, shop_id: p.shop_id, courier_id: p.courier_id };
  const c = await cookies();
  await setTokens(token, r.j.refresh_token);
  c.set("wt_prof", JSON.stringify(prof), opts(60 * 60 * 24 * 7));
  c.delete("wt_session");                                 // leave demo mode
  return { ok: true };
}

export async function sbSignOut() {
  const c = await cookies();
  const t = c.get("wt_sb")?.value;
  if (t) await fetch(`${URL_}/auth/v1/logout`, { method: "POST", headers: { apikey: KEY!, authorization: `Bearer ${t}` } }).catch(() => {});
  for (const k of ["wt_sb", "wt_sbr", "wt_prof"]) c.delete(k);
}

/** Session for a role, refreshing the access token when it is about to expire. */
export async function getSess(role: Role): Promise<Sess | null> {
  if (!sbAuthEnabled) return null;
  const c = await cookies();
  let token = c.get("wt_sb")?.value; const rt = c.get("wt_sbr")?.value, raw = c.get("wt_prof")?.value;
  if (!rt || !raw) return null;
  let exp = token ? jwt(token).exp : 0;
  if (!token || exp - Date.now() / 1000 < 60) {
    const r = await gotrue("token?grant_type=refresh_token", { refresh_token: rt });
    if (!r.ok || !r.j.access_token) return null;
    token = r.j.access_token as string; exp = jwt(token).exp;
    await setTokens(token, r.j.refresh_token);
  }
  let prof: Prof; try { prof = JSON.parse(raw); } catch { return null; }
  if (prof.uid !== jwt(token!).sub || prof.role !== ROLE_DB[role]) return null;      // RLS is still the real gate
  return { token: token!, exp, prof };
}

/* ───────── PostgREST as the user ───────── */
export class SbError extends Error { constructor(m: string, public status = 400) { super(m); } }
async function call(token: string, path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, cache: "no-store", headers: { apikey: KEY!, authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers as object) } });
  const t = await r.text(); const j = t ? JSON.parse(t) : null;
  if (!r.ok) throw new SbError(String(j?.message ?? "error"), r.status);
  return j;
}
export const pg = (token: string, path: string) => call(token, path);
export const patch = (token: string, path: string, body: object) => call(token, path, { method: "PATCH", body: JSON.stringify(body) });
export const rpc = (token: string, fn: string, args: object = {}) => call(token, `rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });

/* ───────── Storage (always as the caller: RLS policies decide) ───────── */
export const publicUrl = (p?: string | null) => (p && p.startsWith("/storage/") ? `${URL_}${p}` : p ?? undefined);

export async function storagePut(token: string | null, bucket: string, path: string, body: ArrayBuffer, contentType: string) {
  const r = await fetch(`${URL_}/storage/v1/object/${bucket}/${path}`, {
    method: "POST", cache: "no-store", body,
    headers: { apikey: KEY!, authorization: `Bearer ${token ?? KEY}`, "content-type": contentType, "x-upsert": "false" },
  });
  if (!r.ok) throw new SbError("upload_failed", r.status);
}

/** Short-lived signed URL for a private object (the caller's own JWT must pass the select policy). */
export async function storageSign(token: string, bucket: string, path: string): Promise<string | null> {
  const r = await fetch(`${URL_}/storage/v1/object/sign/${bucket}/${path}`, {
    method: "POST", cache: "no-store", headers: { apikey: KEY!, authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ expiresIn: 120 }),
  });
  if (!r.ok) return null;
  const j = await r.json().catch(() => null);
  return j?.signedURL ? `${URL_}/storage/v1${j.signedURL}` : null;
}
