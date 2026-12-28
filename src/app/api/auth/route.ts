import { cookies } from "next/headers";
import { bad, json, limited, str } from "@/lib/api";
import { login } from "@/lib/store";
import { courierEmail, sbAuthEnabled, sbSignIn, sbSignOut, type Role } from "@/lib/sb-session";

export async function POST(req: Request) {
  if (await limited("auth", 10)) return bad("محاولات كثيرة، انتظر دقيقة", 429);
  const b = await req.json().catch(() => ({}));
  const role = str(b.role, 10) as Role;
  if (!["shop", "courier", "admin"].includes(role)) return bad("role");

  if (b.mode === "sb") {                                   // real Supabase Auth
    if (!sbAuthEnabled) return bad("Supabase غير مفعّل");
    let email = str(b.email, 120).toLowerCase(), secret = str(b.password, 100);
    if (role === "courier") {
      const phone = str(b.phone, 20).replace(/[\s-]/g, ""); secret = str(b.pin, 12);
      if (!/^07\d{9}$/.test(phone)) return bad("رقم الهاتف غير صحيح (07xxxxxxxxx)");
      email = courierEmail(phone);
    }
    if (!email || !secret) return bad("أدخل بيانات الدخول");
    const r = await sbSignIn(role, email, secret);
    return r.ok ? json({ ok: true }) : bad(r.error, 401);
  }

  const sid = login(role, str(b.id, 40), str(b.pin, 8));     // demo (in-memory) login
  if (!sid) return bad("بيانات غير صحيحة", 401);
  const c = await cookies();
  for (const k of ["wt_sb", "wt_sbr", "wt_prof"]) c.delete(k);
  c.set("wt_session", sid, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 86400 });
  return json({ ok: true });
}
export async function DELETE() {
  await sbSignOut();
  (await cookies()).delete("wt_session");
  return json({ ok: true });
}
