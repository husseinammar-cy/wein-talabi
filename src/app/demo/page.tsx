"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

type D = { featured?: { id: string; token: string; status: string }; fresh?: { id: string; token: string; status: string }; shops: { id: string; name: string; pin: string }[];
  couriers: { phone: string; name: string; pin: string }[]; cfg: { moveSeconds: number; autopilot: boolean }; counts: Record<string, number>; outbox: { ts: string; trigger: string; text: string; to: string }[] };

export default function Demo() {
  const [d, setD] = useState<D | null>(null);
  const [extra, setExtra] = useState<string | null>(null);
  const load = useCallback(async () => setD(await (await fetch("/api/demo", { cache: "no-store" })).json()), []);
  useEffect(() => { load(); const i = setInterval(load, 3000); return () => clearInterval(i); }, [load]);
  const post = async (b: object) => { const r = await (await fetch("/api/demo", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json(); await load(); return r; };
  if (!d) return <main className="p-6">…</main>;
  return (
    <main className="mx-auto max-w-2xl space-y-4 p-4 pb-20">
      <h1 className="text-3xl font-black text-accent">▶️ وضع العرض التجريبي</h1>
      <p className="muted">{d.counts.shops} متاجر · {d.counts.couriers} مندوبين · {d.counts.orders} طلب في بغداد. المندوبون يتحركون تلقائياً كل ثانية.</p>

      <section className="card space-y-3">
        <h2 className="text-lg font-bold">1) صفحة الزبون (افتحها على الموبايل)</h2>
        {d.featured && <Link className="btn-primary w-full" href={`/t/${d.featured.token}`} target="_blank">🛵 طلب بالطريق — مندوب يتحرك ({d.featured.id})</Link>}
        {d.fresh && <Link className="btn-ghost w-full" href={`/t/${d.fresh.token}`} target="_blank">🆕 طلب جديد بانتظار التأكيد ({d.fresh.id})</Link>}
        <button className="btn-ghost w-full" onClick={async () => setExtra((await post({ action: "new" })).token)}>➕ طلب جديد (أنت تضغط «أكّد»)</button>
        <button className="btn-ghost w-full" onClick={async () => setExtra((await post({ action: "new", auto: true })).token)}>⚡ طلب جديد يتحرك تلقائياً</button>
        {extra && <Link className="btn-ghost w-full" href={`/t/${extra}`} target="_blank">فتح الطلب الجديد ↗</Link>}
      </section>

      <section className="card space-y-2">
        <h2 className="text-lg font-bold">2) لوحة المتجر</h2>
        <Link href="/shop" className="btn-ghost w-full">🏪 دخول — {d.shops.map((s) => `${s.name} (PIN ${s.pin})`).join(" / ")}</Link>
        <h2 className="pt-2 text-lg font-bold">3) تطبيق المندوب</h2>
        <Link href="/courier" className="btn-ghost w-full">🛵 {d.couriers[0].name}: {d.couriers[0].phone} · PIN {d.couriers[0].pin}</Link>
        <h2 className="pt-2 text-lg font-bold">4) الإدارة</h2>
        <Link href="/admin" className="btn-ghost w-full">🏢 PIN 0000</Link>
      </section>

      <section className="card space-y-3">
        <h2 className="text-lg font-bold">المحاكي</h2>
        <label className="flex items-center justify-between"><span>حركة المندوبين التلقائية</span>
          <input type="checkbox" className="h-6 w-6" checked={d.cfg.autopilot} onChange={(e) => post({ action: "autopilot", value: e.target.checked })} /></label>
        <div className="flex gap-2">{[[20, "سريع"], [60, "عادي"], [120, "بطيء"]].map(([v, l]) => (
          <button key={v} className={`btn flex-1 ${d.cfg.moveSeconds === v ? "bg-accent text-white" : "btn-ghost"}`} onClick={() => post({ action: "speed", value: v })}>{l}</button>))}</div>
        <button className="btn-ghost w-full" onClick={async () => { if (confirm("إعادة تهيئة كل بيانات العرض؟")) { await post({ action: "reset" }); setExtra(null); } }}>♻️ إعادة تهيئة العرض</button>
      </section>

      <section className="card"><h2 className="mb-2 text-lg font-bold">📨 آخر الإشعارات (Telegram / SMS)</h2>
        <ul className="space-y-1 text-sm">{d.outbox.map((m, i) => <li key={i} className="border-b pb-1" style={{ borderColor: "var(--line)" }}><b>{m.to}</b> · <span className="muted">{m.trigger}</span><br />{m.text}</li>)}
          {!d.outbox.length && <li className="muted">لا شيء بعد…</li>}</ul></section>
    </main>
  );
}
