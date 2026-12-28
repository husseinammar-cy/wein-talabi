"use client";
import { useEffect, useState } from "react";

type Role = "shop" | "courier" | "admin";
const TITLE: Record<Role, string> = { shop: "🏪 لوحة المتجر", courier: "🛵 المندوب", admin: "🏢 إدارة شركة التوصيل" };

/** Real Supabase Auth login (email+password for shop/admin, phone+PIN for couriers) with an in-memory demo fallback. */
export default function AuthForm({ role, onOk }: { role: Role; onOk: () => void }) {
  const [sb, setSb] = useState<boolean | null>(null);
  const [mode, setMode] = useState<"sb" | "demo">("demo");
  const [f, setF] = useState({ email: "", password: "", phone: "", pin: "", id: "s-layla" });
  const [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { fetch("/api/config").then((r) => r.json()).then((c) => { setSb(!!c.supabase); if (c.supabase) setMode("sb"); }).catch(() => setSb(false)); }, []);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function go(e: React.FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    const body = mode === "sb" ? { mode, role, email: f.email, password: f.password, phone: f.phone, pin: f.pin } : { mode, role, id: role === "courier" ? f.phone || "07700000001" : f.id, pin: f.pin };
    try {
      const r = await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (r.ok) onOk(); else setErr((await r.json().catch(() => ({}))).error ?? "خطأ");
    } catch { setErr("لا يوجد اتصال بالإنترنت"); }
    setBusy(false);
  }
  if (sb === null) return <main className="min-h-screen" />;
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-4 p-5">
      <h1 className="text-center text-3xl font-black text-accent">{TITLE[role]}</h1>
      {sb && (
        <div className="grid grid-cols-2 gap-2" role="tablist">
          <button type="button" role="tab" aria-selected={mode === "sb"} className={`btn ${mode === "sb" ? "bg-accent text-white" : "btn-ghost"}`} onClick={() => setMode("sb")}>حساب حقيقي</button>
          <button type="button" role="tab" aria-selected={mode === "demo"} className={`btn ${mode === "demo" ? "bg-accent text-white" : "btn-ghost"}`} onClick={() => setMode("demo")}>عرض تجريبي</button>
        </div>)}
      <form onSubmit={go} className="card space-y-3">
        {mode === "sb" && role !== "courier" && <>
          <label className="block"><span className="mb-1 block font-semibold">البريد الإلكتروني</span><input className="input" type="email" dir="ltr" autoComplete="username" value={f.email} onChange={set("email")} required /></label>
          <label className="block"><span className="mb-1 block font-semibold">كلمة المرور</span><input className="input" type="password" dir="ltr" autoComplete="current-password" value={f.password} onChange={set("password")} required /></label></>}
        {mode === "sb" && role === "courier" && <>
          <label className="block"><span className="mb-1 block font-semibold">رقم الهاتف</span><input className="input" inputMode="tel" dir="ltr" autoComplete="username" placeholder="07xxxxxxxxx" value={f.phone} onChange={set("phone")} required /></label>
          <label className="block"><span className="mb-1 block font-semibold">الرمز السري (PIN)</span><input className="input" type="password" inputMode="numeric" dir="ltr" autoComplete="current-password" maxLength={12} value={f.pin} onChange={set("pin")} required /></label></>}
        {mode === "demo" && <>
          {role === "shop" && <select className="input" value={f.id} onChange={set("id")}><option value="s-layla">بوتيك ليلى</option><option value="s-tech">تك هاوس بغداد</option></select>}
          {role === "courier" && <input className="input" inputMode="tel" dir="ltr" placeholder="07700000001" value={f.phone} onChange={set("phone")} />}
          <input className="input" type="password" inputMode="numeric" dir="ltr" placeholder="PIN" value={f.pin} onChange={set("pin")} />
          <p className="text-center text-sm muted">{role === "shop" ? "ليلى 1111 · تك هاوس 2222" : role === "courier" ? "07700000001 · 1234" : "0000"}</p></>}
        {err && <p role="alert" className="text-bad">{err}</p>}
        <button className="btn-primary w-full text-lg" disabled={busy}>{busy ? "…" : "دخول"}</button>
        {mode === "sb" && <p className="text-center text-sm muted">بيانات الدخول التجريبية الحقيقية في ملف <code>demo-logins.local.md</code></p>}
      </form>
    </main>
  );
}
