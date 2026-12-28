"use client";
import { useState } from "react";

export type Staff = { user_id: string; role: "shop_owner" | "courier"; login: string; name: string; active: boolean };
type Zone = { id: string; name: string };

export default function StaffSection({ staff, zones, post }: { staff: Staff[]; zones: Zone[]; post: (b: object) => Promise<Response> }) {
  const [f, setF] = useState({ role: "courier", login: "", secret: "", name: "", zoneId: zones[0]?.id ?? "" });
  const [msg, setMsg] = useState("");
  async function run(b: object, ok = "تم ✅") { setMsg("…"); const r = await post(b); setMsg(r.ok ? ok : (await r.json().catch(() => ({}))).error ?? "خطأ"); return r.ok; }
  const reset = async (u: Staff) => {
    const s = prompt(u.role === "courier" ? "رمز PIN جديد (6 أرقام) لـ " + u.name : "كلمة مرور جديدة (10 أحرف على الأقل) لـ " + u.name);
    if (s) await run({ action: "staffReset", userId: u.user_id, secret: s }, "تم تغيير السر ✅");
  };
  const c = f.role === "courier";
  return (
    <section className="card"><h2 className="mb-2 text-lg font-bold">👥 الموظفون (متاجر ومندوبون)</h2>
      <form className="grid gap-2 md:grid-cols-6" onSubmit={async (e) => { e.preventDefault(); if (await run({ action: "staffCreate", ...f })) setF({ ...f, login: "", secret: "", name: "" }); }}>
        <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="courier">مندوب</option><option value="shop_owner">متجر</option></select>
        <input className="input" placeholder={c ? "اسم المندوب" : "اسم المتجر"} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        <input className="input" dir="ltr" placeholder={c ? "07xxxxxxxxx" : "البريد الإلكتروني"} value={f.login} onChange={(e) => setF({ ...f, login: e.target.value })} required />
        <input className="input" dir="ltr" placeholder={c ? "PIN (6 أرقام)" : "كلمة المرور (10+)"} value={f.secret} onChange={(e) => setF({ ...f, secret: e.target.value })} required />
        {c ? <select className="input" value={f.zoneId} onChange={(e) => setF({ ...f, zoneId: e.target.value })}>{zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select> : <span />}
        <button className="btn-primary">➕ إضافة</button>
      </form>
      {msg && <p role="status" className="mt-2 text-sm">{msg}</p>}
      <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[520px]"><tbody>{staff.map((u) => (
        <tr key={u.user_id} className="border-t" style={{ borderColor: "var(--line)" }}>
          <td className="p-2 font-semibold">{u.name}</td><td className="muted text-sm">{u.role === "courier" ? "مندوب" : "متجر"}</td><td dir="ltr" className="text-sm">{u.login}</td>
          <td><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${u.active ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>{u.active ? "فعّال" : "موقوف"}</span></td>
          <td className="text-end"><button className="btn-ghost !min-h-[40px] !px-3" onClick={() => reset(u)}>🔑 تغيير السر</button>{" "}
            <button className="btn-ghost !min-h-[40px] !px-3" onClick={() => run({ action: "staffActive", userId: u.user_id, active: !u.active })}>{u.active ? "⏸ إيقاف" : "▶ تفعيل"}</button></td></tr>))}</tbody></table></div>
      <p className="mt-2 text-xs muted">الإيقاف يمنع الدخول الجديد فوراً؛ الجلسة المفتوحة تنتهي خلال ساعة كحد أقصى.</p>
    </section>);
}
