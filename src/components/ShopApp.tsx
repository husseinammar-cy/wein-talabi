"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatClock } from "@/lib/eta";
import { money } from "@/lib/i18n";
import { parseCsv, parseItems } from "@/lib/csv";
import { waLink } from "@/lib/notify";
import { useLive } from "@/lib/useLive";
import { FAIL_AR, STATUS_AR, STATUS_COLOR, type Status } from "@/lib/types";
import Sheet from "./Sheet";
import AuthForm from "./AuthForm";

const LiveMap = dynamic(() => import("./LiveMap"), { ssr: false, loading: () => <div className="skeleton h-96" /> });

type Ev = { status: Status; ts: string; photo?: string; reason?: string };
type O = { id: string; ref: string; voiceAudio?: boolean; customerName: string; phone: string; address: string; landmark: string; zoneId: string; courierId: string; status: Status; amount: number; fee: number;
  items: { name: string; qty: number }[]; token: string; etaFrom?: string; etaTo?: string; dest: { lat: number; lng: number }; createdAt: string; events: Ev[];
  failReason?: string; cashCollected?: number; allowOverride: boolean; overrideReason?: string };
type Snap = {
  shop: { id: string; name: string };
  kpi: { total: number; out: number; delivered: number; failed: number; avgMin: number; cashCollected: number; cashHanded: number; cashPending: number; successRate: number };
  orders: O[]; couriers: { id: string; name: string; pos: { lat: number; lng: number } }[]; zones: { id: string; name: string; fee: number }[];
  zoneAvg: { zone: string; min: number }[]; daily: { d: string; orders: number; delivered: number; rate: number }[];
  settlements: { courierId: string; courier: string; delivered: number; collected: number; handedOver: number; diff: number; courierConfirmed: boolean; shopConfirmed: boolean }[];
};
const TABS = [["overview", "📊 نظرة عامة"], ["orders", "📦 الطلبات"], ["settle", "💵 التسويات"], ["returns", "↩️ المرتجعات"]] as const;

export default function ShopApp() {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => { fetch("/api/shop").then((r) => setOk(r.ok)).catch(() => setOk(false)); }, []);
  if (ok === null) return <main className="p-6">…</main>;
  if (!ok) return <AuthForm role="shop" onOk={() => setOk(true)} />;
  return <Dash onOut={() => setOk(false)} />;
}

function Dash({ onOut }: { onOut: () => void }) {
  const { data: d, mode } = useLive<Snap>("/api/stream?kind=shop", "/api/shop", 3000);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("overview");
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState<null | "one" | "csv">(null);
  if (!d) return <main className="space-y-3 p-4"><div className="skeleton h-24" /><div className="skeleton h-96" /></main>;
  const sel = d.orders.find((o) => o.id === open);
  return (
    <main className="mx-auto max-w-6xl space-y-4 px-3 pb-20 pt-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-black text-accent">🏪 {d.shop.name}</h1>
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${mode === "live" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-900"}`}>● {mode === "live" ? "مباشر" : "تحديث دوري"}</span>
          <button className="btn-primary" onClick={() => setCreating("one")}>➕ طلب جديد</button>
          <button className="btn-ghost" onClick={() => setCreating("csv")}>📥 استيراد CSV</button>
          <button className="btn-ghost" onClick={async () => { await fetch("/api/auth", { method: "DELETE" }); onOut(); }}>خروج</button>
        </div>
      </header>
      <nav className="flex gap-2 overflow-x-auto" role="tablist">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`btn whitespace-nowrap ${tab === k ? "bg-accent text-white" : "btn-ghost"}`} onClick={() => setTab(k)}>{l}</button>)}</nav>

      {tab === "overview" && <Overview d={d} onOpen={setOpen} />}
      {tab === "orders" && <Orders d={d} onOpen={setOpen} />}
      {tab === "settle" && <Settle d={d} />}
      {tab === "returns" && <Returns d={d} onOpen={setOpen} />}

      {sel && <Drawer o={sel} d={d} onClose={() => setOpen(null)} />}
      {creating === "one" && <CreateOrder d={d} onClose={() => setCreating(null)} />}
      {creating === "csv" && <CsvImport onClose={() => setCreating(null)} />}
    </main>
  );
}

const Kpi = ({ l, v, sub, tone }: { l: string; v: React.ReactNode; sub?: string; tone?: string }) => (
  <div className="card"><div className="text-sm muted">{l}</div><div className={`text-3xl font-black ${tone ?? ""}`}>{v}</div>{sub && <div className="text-xs muted">{sub}</div>}</div>);

function Overview({ d, onOpen }: { d: Snap; onOpen: (id: string) => void }) {
  const k = d.kpi;
  const active = d.orders.filter((o) => ["out_for_delivery", "arriving", "at_hub", "picked_up"].includes(o.status));
  const markers = [
    ...d.couriers.map((c) => ({ id: "c" + c.id, pos: c.pos, kind: "courier" as const, label: c.name, smooth: true })),
    ...active.map((o) => ({ id: "o" + o.id, pos: o.dest, kind: (o.status === "out_for_delivery" || o.status === "arriving" ? "active" : "order") as "active" | "order", label: o.customerName, onClick: () => onOpen(o.id) })),
  ];
  return (
    <>
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi l="طلبات اليوم" v={k.total} />
        <Kpi l="بالتوصيل الآن" v={k.out} tone="text-warn" />
        <Kpi l="تم التسليم" v={k.delivered} tone="text-ok" />
        <Kpi l="فشل / مرتجع" v={k.failed} tone="text-bad" />
        <Kpi l="متوسط وقت التوصيل" v={`${k.avgMin} د`} sub="من خروج المندوب للتسليم" />
        <div className="card col-span-2"><div className="text-sm muted">النقد: محصّل مقابل معلّق عند المندوب</div>
          <div className="mt-1 flex items-end justify-between"><div><div className="text-2xl font-black text-ok">{money(k.cashCollected)}</div><div className="text-xs muted">محصّل</div></div>
            <div className="text-end"><div className="text-2xl font-black text-warn">{money(k.cashPending)}</div><div className="text-xs muted">معلّق عند المندوبين</div></div></div></div>
        <Kpi l="نسبة نجاح التسليم" v={`${k.successRate}%`} />
      </section>
      <section className="card"><h2 className="mb-2 text-lg font-bold">🗺️ المندوبون والطلبات النشطة <span className="text-sm font-normal muted">(اضغط على علامة لفتح الطلب)</span></h2>
        <LiveMap className="h-[26rem]" markers={markers} /></section>
      <section className="grid gap-3 md:grid-cols-3">
        <div className="card"><h3 className="mb-2 font-bold">الطلبات في اليوم</h3><div dir="ltr" className="h-48"><ResponsiveContainer><BarChart data={d.daily}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="d" fontSize={11} /><YAxis fontSize={11} width={28} /><Tooltip /><Bar dataKey="orders" name="الطلبات" fill="#0e7c66" radius={[6, 6, 0, 0]} /><Bar dataKey="delivered" name="المسلّمة" fill="#16a34a" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div></div>
        <div className="card"><h3 className="mb-2 font-bold">نسبة نجاح التسليم %</h3><div dir="ltr" className="h-48"><ResponsiveContainer><LineChart data={d.daily}><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis dataKey="d" fontSize={11} /><YAxis domain={[60, 100]} fontSize={11} width={28} /><Tooltip /><Line dataKey="rate" name="النجاح %" stroke="#0e7c66" strokeWidth={3} dot /></LineChart></ResponsiveContainer></div></div>
        <div className="card"><h3 className="mb-2 font-bold">متوسط الوقت حسب المنطقة (د)</h3><div dir="ltr" className="h-48"><ResponsiveContainer><BarChart data={d.zoneAvg} layout="vertical"><CartesianGrid strokeDasharray="3 3" opacity={0.3} /><XAxis type="number" fontSize={11} /><YAxis type="category" dataKey="zone" fontSize={11} width={70} /><Tooltip /><Bar dataKey="min" name="دقيقة" fill="#d97706" radius={[0, 6, 6, 0]} /></BarChart></ResponsiveContainer></div></div>
      </section>
      
    </>
  );
}

function Orders({ d, onOpen }: { d: Snap; onOpen: (id: string) => void }) {
  const [f, setF] = useState({ status: "", courier: "", zone: "", date: "", q: "" });
  const rows = d.orders.filter((o) => (!f.status || o.status === f.status) && (!f.courier || o.courierId === f.courier) && (!f.zone || o.zoneId === f.zone)
    && (!f.date || o.createdAt.slice(0, 10) === f.date) && (!f.q || o.phone.includes(f.q) || o.customerName.includes(f.q) || o.id.toLowerCase().includes(f.q.toLowerCase())));
  const set = (k: string) => (e: React.ChangeEvent<HTMLSelectElement | HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const [copied, setCopied] = useState("");
  const link = (t: string) => `${location.origin}/t/${t}`;
  return (
    <section className="card space-y-3">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <input className="input col-span-2 md:col-span-1" placeholder="🔍 اسم / هاتف / رقم" value={f.q} onChange={set("q")} />
        <select className="input" value={f.status} onChange={set("status")}><option value="">كل الحالات</option>{Object.entries(STATUS_AR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select className="input" value={f.courier} onChange={set("courier")}><option value="">كل المندوبين</option>{d.couriers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select className="input" value={f.zone} onChange={set("zone")}><option value="">كل المناطق</option>{d.zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select>
        <input className="input" type="date" value={f.date} onChange={set("date")} />
      </div>
      <div className="text-sm muted">{rows.length} طلب</div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[780px] text-start">
          <thead><tr className="text-sm muted"><th className="p-2 text-start">الطلب</th><th className="text-start">الزبون</th><th className="text-start">المنطقة</th><th className="text-start">الحالة</th><th className="text-start">الوصول</th><th className="text-start">المبلغ</th><th /></tr></thead>
          <tbody>{rows.map((o) => (
            <tr key={o.id} className="cursor-pointer border-t hover:bg-accent-soft/40" style={{ borderColor: "var(--line)" }} onClick={() => onOpen(o.id)}>
              <td className="p-2 font-mono text-sm">{o.ref}</td>
              <td><div className="font-semibold">{o.customerName}</div><div className="text-xs muted" dir="ltr">{o.phone}</div></td>
              <td>{d.zones.find((z) => z.id === o.zoneId)?.name}</td>
              <td><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_COLOR[o.status]}`}>{STATUS_AR[o.status]}</span></td>
              <td className="text-sm">{o.etaFrom ? `${formatClock(o.etaFrom)} – ${formatClock(o.etaTo!)}` : "—"}</td>
              <td className="font-semibold">{money(o.amount + o.fee)}</td>
              <td className="whitespace-nowrap p-2" onClick={(e) => e.stopPropagation()}>
                <button className="btn-ghost !min-h-[44px] !px-3" title="نسخ رابط التتبع" onClick={() => { navigator.clipboard?.writeText(link(o.token)); setCopied(o.id); setTimeout(() => setCopied(""), 1500); }}>{copied === o.id ? "✓" : "🔗"}</button>{" "}
                <a className="btn-ghost !min-h-[44px] !px-3" title="إرسال عبر واتساب" target="_blank" rel="noreferrer" href={waLink(o, d.shop.name, location.origin)}>💬</a>
              </td>
            </tr>))}</tbody>
        </table>
      </div>
    </section>
  );
}

function Settle({ d }: { d: Snap }) {
  const [err, setErr] = useState("");
  async function confirm(courierId: string) {
    const r = await fetch("/api/shop/settle", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courierId }) });
    if (!r.ok) setErr((await r.json()).error);
  }
  return (
    <section className="card">
      <h2 className="mb-1 text-lg font-bold">💵 تسويات اليوم لكل مندوب</h2>
      <p className="mb-3 text-sm muted">المنصة تسجّل فقط ولا تحتفظ بأي أموال. يجب أن يؤكد المندوب والمتجر كل تسليم نقد.</p>
      {err && <p role="alert" className="text-bad">{err}</p>}
      <div className="overflow-x-auto"><table className="w-full min-w-[640px]">
        <thead><tr className="text-sm muted"><th className="p-2 text-start">المندوب</th><th className="text-start">مسلّمة</th><th className="text-start">النقد المحصّل</th><th className="text-start">سُلّم للمتجر</th><th className="text-start">الفرق</th><th className="text-start">التأكيد</th></tr></thead>
        <tbody>{d.settlements.map((s) => (
          <tr key={s.courierId} className="border-t" style={{ borderColor: "var(--line)" }}>
            <td className="p-2 font-semibold">{s.courier}</td><td>{s.delivered}</td><td>{money(s.collected)}</td><td>{money(s.handedOver)}</td>
            <td className={s.diff ? "font-bold text-bad" : "text-ok"}>{s.diff ? money(s.diff) : "✓ مطابق"}</td>
            <td>{s.shopConfirmed ? <span className="text-ok">✓ الطرفان أكّدا</span> : s.courierConfirmed ? <button className="btn-primary !min-h-[44px]" onClick={() => confirm(s.courierId)}>أؤكد الاستلام</button> : <span className="muted">بانتظار المندوب</span>}</td>
          </tr>))}</tbody></table></div>
    </section>
  );
}

function Returns({ d, onOpen }: { d: Snap; onOpen: (id: string) => void }) {
  const rows = d.orders.filter((o) => o.status === "failed" || o.status === "returned");
  return (
    <section className="card"><h2 className="mb-3 text-lg font-bold">↩️ الفاشلة والمرتجعة</h2>
      {!rows.length && <p className="muted">لا توجد طلبات فاشلة 🎉</p>}
      <div className="grid gap-3 md:grid-cols-2">{rows.map((o) => {
        const photos = o.events.filter((e) => e.photo);
        return (
          <article key={o.id} className="rounded-xl border p-3" style={{ borderColor: "var(--line)" }}>
            <div className="flex justify-between"><b>{o.customerName}</b><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_COLOR[o.status]}`}>{STATUS_AR[o.status]}</span></div>
            <div className="text-sm muted">{o.ref} · {o.address}</div>
            <p className="mt-1">السبب: <b>{o.failReason ? FAIL_AR[o.failReason] : "—"}</b></p>
            <div className="mt-2 flex gap-2">{photos.slice(-2).map((p, i) => <img key={i} src={p.photo} alt="إثبات" width={110} height={70} className="rounded-lg border" style={{ borderColor: "var(--line)" }} />)}</div>
            <button className="btn-ghost mt-2 w-full" onClick={() => onOpen(o.id)}>فتح الطلب</button>
          </article>);
      })}</div></section>
  );
}

function Drawer({ o, d, onClose }: { o: O; d: Snap; onClose: () => void }) {
  const [reason, setReason] = useState(""), [msg, setMsg] = useState("");
  const live = o.status === "out_for_delivery" || o.status === "arriving";
  const post = async (url: string, body: object) => { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); setMsg(r.ok ? "تم ✅" : (await r.json()).error); };
  return (
    <Sheet title={`${o.ref} — ${o.customerName}`} onClose={onClose}>
      <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_COLOR[o.status]}`}>{STATUS_AR[o.status]}</span>
      <dl className="mt-3 space-y-1.5 text-sm">
        <div className="flex justify-between"><dt className="muted">الهاتف</dt><dd dir="ltr">{o.phone}</dd></div>
        <div className="flex justify-between gap-4"><dt className="muted">العنوان</dt><dd className="text-end">{o.address}<br />📍 {o.landmark}</dd></div>
        <div className="flex justify-between"><dt className="muted">المندوب</dt><dd>{d.couriers.find((c) => c.id === o.courierId)?.name}</dd></div>
        <div className="flex justify-between"><dt className="muted">المنتجات</dt><dd>{o.items.map((i) => `${i.name} ×${i.qty}`).join("، ")}</dd></div>
        <div className="flex justify-between"><dt className="muted">الإجمالي (شامل التوصيل)</dt><dd className="font-bold">{money(o.amount + o.fee)}</dd></div>
      </dl>
      <ol className="mt-3 space-y-1 border-s-2 ps-3 text-sm" style={{ borderColor: "var(--line)" }}>{o.events.map((e, i) => <li key={i}>{formatClock(e.ts)} — <b>{STATUS_AR[e.status]}</b>{e.reason ? ` (${FAIL_AR[e.reason] ?? e.reason})` : ""}{e.photo && <> · <a className="text-accent underline" href={e.photo} target="_blank" rel="noreferrer">📷</a></>}</li>)}</ol>
      {o.voiceAudio && <div className="mt-3"><div className="mb-1 text-sm muted">🎙️ ملاحظة صوتية من الزبون</div><audio controls preload="none" src={`/api/shop/voice?order=${o.id}`} className="w-full" /></div>}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button className="btn-ghost" onClick={() => navigator.clipboard?.writeText(`${location.origin}/t/${o.token}`)}>🔗 نسخ الرابط</button>
        <a className="btn-primary" target="_blank" rel="noreferrer" href={waLink(o, d.shop.name, location.origin)}>💬 واتساب</a>
        <a className="btn-ghost col-span-2" target="_blank" href={`/t/${o.token}`}>👁️ فتح صفحة الزبون</a>
        {o.status === "failed" && <button className="btn-ghost col-span-2" onClick={() => post("/api/shop/returned", { orderId: o.id })}>↩️ تم إرجاعه للمتجر</button>}
      </div>
      {live && !o.allowOverride && (
        <div className="mt-4 rounded-xl border p-3" style={{ borderColor: "var(--line)" }}>
          <div className="mb-1 font-semibold">السماح بالتسليم بدون رمز (صورة + GPS)</div>
          <input className="input" placeholder="السبب (إلزامي، يُسجَّل)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn-ghost mt-2 w-full" onClick={() => post("/api/shop/override", { orderId: o.id, reason })}>تفعيل</button>
        </div>)}
      {o.allowOverride && o.overrideReason && <p className="mt-3 text-sm text-warn">⚠️ تم السماح بالتسليم بدون رمز: {o.overrideReason}</p>}
      {msg && <p role="status" className="mt-2">{msg}</p>}
    </Sheet>
  );
}

function CreateOrder({ d, onClose }: { d: Snap; onClose: () => void }) {
  const [f, setF] = useState({ customerName: "", phone: "", address: "", landmark: "", items: "", amount: "", zoneId: d.zones[0].id, mapsLink: "" });
  const [err, setErr] = useState(""), [done, setDone] = useState<string | null>(null);
  const zone = d.zones.find((z) => z.id === f.zoneId)!;
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    const r = await fetch("/api/shop/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...f, amount: +f.amount, items: parseItems(f.items) }) });
    const j = await r.json(); if (!r.ok) return setErr(j.error); setDone(j.token);
  }
  if (done) return (
    <Sheet title="تم إنشاء الطلب ✅" onClose={onClose}>
      <p className="mb-3">أرسل رابط التتبع للزبون:</p>
      <a className="btn-primary w-full" target="_blank" rel="noreferrer" href={waLink({ phone: f.phone, customerName: f.customerName, token: done }, d.shop.name, location.origin)}>💬 إرسال عبر واتساب</a>
      <button className="btn-ghost mt-2 w-full" onClick={() => navigator.clipboard?.writeText(`${location.origin}/t/${done}`)}>🔗 نسخ الرابط</button>
    </Sheet>);
  return (
    <Sheet title="طلب جديد" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <input className="input" placeholder="اسم الزبون" value={f.customerName} onChange={set("customerName")} required />
        <input className="input" placeholder="الهاتف 07xxxxxxxxx" inputMode="tel" dir="ltr" value={f.phone} onChange={set("phone")} required />
        <input className="input" placeholder="العنوان (محلة/زقاق/دار)" value={f.address} onChange={set("address")} required />
        <input className="input" placeholder="أقرب نقطة دالة (مثال: قرب جامع …)" value={f.landmark} onChange={set("landmark")} />
        <input className="input" placeholder="المنتجات: عباية x1; وشاح x2" value={f.items} onChange={set("items")} />
        <div className="grid grid-cols-2 gap-2">
          <input className="input" placeholder="مبلغ الطلب (د.ع)" inputMode="numeric" dir="ltr" value={f.amount} onChange={set("amount")} required />
          <select className="input" value={f.zoneId} onChange={set("zoneId")}>{d.zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select>
        </div>
        <div className="rounded-xl bg-accent-soft p-3 text-accent-dark dark:bg-emerald-950 dark:text-emerald-200">أجرة التوصيل (تلقائي): <b>{money(zone.fee)}</b> · الإجمالي على الزبون: <b>{money(zone.fee + (+f.amount || 0))}</b></div>
        <input className="input" placeholder="رابط موقع الزبون (اختياري — Google Maps)" dir="ltr" value={f.mapsLink} onChange={set("mapsLink")} />
        {err && <p role="alert" className="text-bad">{err}</p>}
        <button className="btn-primary w-full text-lg">إنشاء الطلب</button>
      </form>
    </Sheet>
  );
}

function CsvImport({ onClose }: { onClose: () => void }) {
  const [msg, setMsg] = useState("");
  const sample = "name,phone,address,landmark,items,amount,zone\nعلي الجبوري,07701234567,المنصور محلة 609,قرب مول المنصور,عباية x1; وشاح x2,44000,المنصور";
  async function onFile(file: File) {
    const rows = parseCsv(await file.text());
    const [h, ...body] = rows; const ix = (n: string) => h.findIndex((x) => x.trim().toLowerCase() === n);
    const zones = await (await fetch("/api/shop")).json() as Snap;
    const payload = body.map((r) => ({
      customerName: r[ix("name")], phone: r[ix("phone")], address: r[ix("address")], landmark: r[ix("landmark")] ?? "",
      items: parseItems(r[ix("items")] ?? ""), amount: +(r[ix("amount")] ?? 0),
      zoneId: zones.zones.find((z) => z.name === r[ix("zone")]?.trim() || z.id === r[ix("zone")]?.trim())?.id,
    }));
    const res = await fetch("/api/shop/orders", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rows: payload }) });
    const j = await res.json();
    setMsg(res.ok ? `تم إنشاء ${j.created} طلب${j.errors.length ? ` — أسطر فيها أخطاء: ${j.errors.join("، ")}` : ""}` : j.error);
  }
  return (
    <Sheet title="استيراد طلبات من CSV" onClose={onClose}>
      <p className="mb-2 text-sm muted">الأعمدة: name, phone, address, landmark, items, amount, zone</p>
      <pre className="overflow-x-auto rounded-xl p-3 text-xs" dir="ltr" style={{ background: "var(--bg)" }}>{sample}</pre>
      <button className="btn-ghost mt-2 w-full" onClick={() => { const a = document.createElement("a"); a.href = "data:text/csv;charset=utf-8,\uFEFF" + encodeURIComponent(sample); a.download = "orders-template.csv"; a.click(); }}>⬇️ تحميل نموذج</button>
      <input type="file" accept=".csv,text/csv" className="input mt-3" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      {msg && <p role="status" className="mt-3 font-semibold">{msg}</p>}
    </Sheet>
  );
}
