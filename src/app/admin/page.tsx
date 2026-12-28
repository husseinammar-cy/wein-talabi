"use client";
import { useEffect, useState } from "react";
import { money } from "@/lib/i18n";
import { STATUS_AR, STATUS_COLOR, type Status } from "@/lib/types";
import { useLive } from "@/lib/useLive";
import AuthForm from "@/components/AuthForm";
import StaffSection, { type Staff } from "@/components/StaffSection";

type A = { staff?: Staff[]; zones: { id: string; name: string; fee: number; avgMin: number }[]; couriers: { id: string; name: string; zoneId: string; active: number; queue: number }[];
  orders: { id: string; ref: string; customerName: string; zoneId: string; courierId: string; status: Status; shop: string }[]; outbox: { trigger: string; text: string; to: string }[]; audit: { ts: string; who: string; action: string; orderId: string }[] };

export default function Admin() {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => { fetch("/api/admin").then((r) => setOk(r.ok)); }, []);
  if (ok === null) return <main className="p-6">…</main>;
  if (!ok) return <AuthForm role="admin" onOk={() => setOk(true)} />;
  return <Panel />;
}

function Panel() {
  const { data: a } = useLive<A>("/api/stream?kind=admin", "/api/admin", 3000);
  const post = (b: object) => fetch("/api/admin", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
  if (!a) return <main className="p-6">…</main>;
  return (
    <main className="mx-auto max-w-5xl space-y-4 p-3 pb-20">
      <h1 className="text-2xl font-black text-accent">🏢 إدارة شركة التوصيل</h1>
      <section className="card"><h2 className="mb-2 text-lg font-bold">المناطق والأسعار (تنطبق على الطلبات الجديدة)</h2>
        <div className="grid gap-2 md:grid-cols-3">{a.zones.map((z) => (
          <label key={z.id} className="flex items-center justify-between gap-2 rounded-xl border p-3" style={{ borderColor: "var(--line)" }}><span className="font-semibold">{z.name}</span>
            <span className="flex items-center gap-1"><input className="input !w-28 text-center" inputMode="numeric" dir="ltr" defaultValue={z.fee} onBlur={(e) => post({ action: "fee", zoneId: z.id, fee: +e.target.value })} /><span className="text-sm muted">د.ع</span></span></label>))}</div></section>
      {a.staff && <StaffSection staff={a.staff} zones={a.zones} post={post} />}
      <section className="card"><h2 className="mb-2 text-lg font-bold">المندوبون</h2>
        <div className="overflow-x-auto"><table className="w-full min-w-[520px]"><thead><tr className="text-sm muted"><th className="p-2 text-start">المندوب</th><th className="text-start">المنطقة</th><th className="text-start">بالتوصيل</th><th className="text-start">بالطابور</th></tr></thead>
          <tbody>{a.couriers.map((c) => <tr key={c.id} className="border-t" style={{ borderColor: "var(--line)" }}><td className="p-2 font-semibold">{c.name}</td>
            <td><select className="input !w-40" value={c.zoneId ?? ""} onChange={(e) => post({ action: "zone", courierId: c.id, zoneId: e.target.value })}>{a.zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select></td>
            <td>{c.active}</td><td>{c.queue}</td></tr>)}</tbody></table></div></section>
      <section className="card"><h2 className="mb-2 text-lg font-bold">تعيين الطلبات للمندوبين</h2>
        <div className="max-h-96 overflow-y-auto"><table className="w-full min-w-[560px]"><tbody>{a.orders.map((o) => (
          <tr key={o.id} className="border-t" style={{ borderColor: "var(--line)" }}><td className="p-2 font-mono text-sm">{o.ref}</td><td>{o.customerName}<div className="text-xs muted">{o.shop} · {a.zones.find((z) => z.id === o.zoneId)?.name}</div></td>
            <td><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_COLOR[o.status]}`}>{STATUS_AR[o.status]}</span></td>
            <td><select className="input !w-32" value={o.courierId ?? ""} disabled={["out_for_delivery", "arriving"].includes(o.status)} onChange={(e) => post({ action: "assign", orderId: o.id, courierId: e.target.value })}>{a.couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></td></tr>))}</tbody></table></div></section>
      <section className="grid gap-3 md:grid-cols-2">
        <div className="card"><h2 className="mb-2 text-lg font-bold">📨 الإشعارات المرسلة</h2><ul className="space-y-1 text-sm">{a.outbox.map((m, i) => <li key={i}><b>{m.to}</b> · <span className="muted">{m.trigger}</span> — {m.text}</li>)}</ul></div>
        <div className="card"><h2 className="mb-2 text-lg font-bold">🔎 سجل الاطلاع على بيانات الزبائن</h2><ul className="space-y-1 text-sm">{a.audit.length ? a.audit.map((x, i) => <li key={i}>{new Date(x.ts).toLocaleTimeString("ar-IQ")} · {x.who} · {x.action} · {x.orderId}</li>) : <li className="muted">لا شيء</li>}</ul></div></section>
    </main>
  );
}
