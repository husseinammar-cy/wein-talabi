"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { FAIL_AR, FAIL_REASONS, STATUS_AR, STATUS_COLOR, type Status } from "@/lib/types";
import { money } from "@/lib/i18n";
import { useLive } from "@/lib/useLive";
import Sheet from "./Sheet";
import AuthForm from "./AuthForm";
import { toJpeg } from "@/lib/image";

type Proof = (orderId: string, kind: "pickup" | "delivery") => Promise<Record<string, unknown> | null>;
type O = { voiceAudio?: boolean; id: string; ref: string; dest: { lat: number; lng: number }; customerName: string; address: string; landmark: string; status: Status; items: { name: string; qty: number }[]; amount: number; fee: number; total: number;
  stopSeq: number; allowOverride: boolean; shop: string; failReason?: string; cashCollected?: number; attemptsLeft: number };
type Snap = { courier: { id: string; name: string }; orders: O[]; cash: { collected: number; handedOver: number } };
type Q = { id: string; body: Record<string, unknown> };
const NEXT: Record<string, Status> = { pickup: "picked_up", hub: "at_hub", start: "out_for_delivery", arrive: "arriving", deliver: "delivered", fail: "failed" };
const QKEY = "wt_queue";

export default function CourierApp() {
  const [auth, setAuth] = useState<boolean | null>(null);
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    fetch("/api/courier").then((r) => setAuth(r.ok)).catch(() => setAuth(!!localStorage.getItem("wt_c_ok")));
  }, []);
  if (auth === null) return <main className="p-6">…</main>;
  if (!auth) return <AuthForm role="courier" onOk={() => { localStorage.setItem("wt_c_ok", "1"); setAuth(true); }} />;
  return <Main onOut={() => { localStorage.removeItem("wt_c_ok"); setAuth(false); }} />;
}

function Main({ onOut }: { onOut: () => void }) {
  const { data, mode } = useLive<Snap>("/api/stream?kind=courier", "/api/courier", 5000);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [queue, setQueue] = useState<Q[]>([]);
  const [sheet, setSheet] = useState<null | { kind: "deliver" | "fail"; o: O }>(null);
  const [toast, setToast] = useState("");
  const [optim, setOptim] = useState<Record<string, Status>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingPhoto = useRef<((f: File | null) => void) | null>(null);

  useEffect(() => { if (data) { setSnap(data); setOptim((p) => Object.fromEntries(Object.entries(p).filter(([id, s]) => data.orders.find((o) => o.id === id)?.status !== s && queue.some((q) => q.body.orderId === id)))); } }, [data]); // eslint-disable-line
  useEffect(() => { try { setQueue(JSON.parse(localStorage.getItem(QKEY) ?? "[]")); const s = localStorage.getItem("wt_snap"); if (s) setSnap(JSON.parse(s)); } catch {} }, []);
  useEffect(() => { if (snap) localStorage.setItem("wt_snap", JSON.stringify(snap)); }, [snap]);
  useEffect(() => { localStorage.setItem(QKEY, JSON.stringify(queue)); }, [queue]);

  const flash = (m: string) => { setToast(m); setTimeout(() => setToast(""), 3500); };

  /* ── offline queue: send now, else keep and sync later ── */
  const flush = useCallback(async () => {
    const q: Q[] = JSON.parse(localStorage.getItem(QKEY) ?? "[]");
    const rest: Q[] = [];
    for (const item of q) {
      try { const r = await fetch("/api/courier/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(item.body) }); if (r.status >= 500) rest.push(item); }
      catch { rest.push(item); }
    }
    setQueue(rest);
  }, []);
  useEffect(() => { const f = () => flush(); window.addEventListener("online", f); const i = setInterval(f, 15000); return () => { window.removeEventListener("online", f); clearInterval(i); }; }, [flush]);

  async function send(body: Record<string, unknown>): Promise<boolean> {
    try {
      const r = await fetch("/api/courier/action", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) { flash((await r.json().catch(() => ({}))).error ?? "خطأ"); return false; }
      return true;
    } catch {
      setQueue((q) => [...q, { id: crypto.randomUUID(), body }]);
      const to = NEXT[String(body.action)];
      if (to) setOptim((p) => ({ ...p, [String(body.orderId)]: to }));
      flash("لا يوجد إنترنت — تم الحفظ وسيُرسل تلقائياً 📶");
      return true;
    }
  }
  const pickPhoto = (): Promise<File | null> => new Promise((res) => { pendingPhoto.current = res; fileRef.current?.click(); });
  /** Take a photo → downscale → upload to Storage. Returns the fields to merge into the action, or null (cancelled / failed). */
  const proof: Proof = async (orderId, kind) => {
    const f = await pickPhoto(); if (!f) return null;
    flash("جاري رفع الصورة…");
    try {
      const blob = await toJpeg(f);
      const r = await fetch(`/api/courier/upload?order=${orderId}&kind=${kind}`, { method: "POST", headers: { "content-type": "image/jpeg" }, body: blob });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { flash(j.error ?? "تعذّر رفع الصورة — تحقق من الإنترنت وأعد المحاولة"); return null; }
      setToast(""); return j.path ? { photo: true, photoPath: j.path } : { photo: true };
    } catch { flash("تعذّر رفع الصورة — تحقق من الإنترنت وأعد المحاولة"); return null; }
  };

  const orders = (snap?.orders ?? []).map((o) => (optim[o.id] ? { ...o, status: optim[o.id] } : o));
  const live = orders.some((o) => o.status === "out_for_delivery" || o.status === "arriving");

  /* ── GPS: ONLY while an order is out for delivery, every ~12 s, stops by itself ── */
  useEffect(() => {
    if (!live || !("geolocation" in navigator)) return;
    const tick = () => navigator.geolocation.getCurrentPosition(
      (p) => { const { latitude: lat, longitude: lng } = p.coords; if (lat > 29 && lat < 38 && lng > 38 && lng < 49) fetch("/api/courier/location", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lat, lng }) }).catch(() => {}); },
      () => {}, { enableHighAccuracy: false, maximumAge: 10_000, timeout: 8_000 });
    tick(); const i = setInterval(tick, 12_000);
    return () => clearInterval(i);
  }, [live]);

  // Demo helper: sends positions walking toward the current stop (no real GPS needed on a laptop)
  const [sim, setSim] = useState(false);
  useEffect(() => {
    if (!sim || !live) return;
    const cur = orders.find((o) => o.status === "out_for_delivery" || o.status === "arriving");
    if (!cur?.dest) return;
    let k = 0;
    const i = setInterval(() => {
      k = Math.min(k + 0.08, 0.95);
      const lat = 33.3128 + (cur.dest.lat - 33.3128) * k, lng = 44.3615 + (cur.dest.lng - 44.3615) * k;
      fetch("/api/courier/location", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lat, lng }) }).catch(() => {});
    }, 2000);
    return () => clearInterval(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sim, live, orders.find((o) => o.status === "out_for_delivery" || o.status === "arriving")?.id]);

  if (!snap) return <main className="p-6">جاري التحميل…</main>;
  const current = orders.find((o) => !["delivered", "returned", "failed", "rescheduled"].includes(o.status));
  const upcoming = orders.filter((o) => o !== current && !["delivered", "returned", "failed", "rescheduled"].includes(o.status));
  const finished = orders.filter((o) => ["delivered", "returned", "failed", "rescheduled"].includes(o.status));
  const toHand = snap.cash.collected - snap.cash.handedOver;

  return (
    <main className="mx-auto max-w-lg space-y-3 px-3 pb-24 pt-3">
      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { pendingPhoto.current?.(e.target.files?.[0] ?? null); e.target.value = ""; pendingPhoto.current = null; }} />
      <header className="flex items-center justify-between">
        <div><div className="text-xl font-extrabold">👋 {snap.courier.name}</div>
          <div className="text-sm muted">طلبات اليوم: {orders.length} · المتبقي: {upcoming.length + (current ? 1 : 0)}</div></div>
        <div className="flex items-center gap-2">
          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${mode === "live" ? "bg-green-100 text-green-800" : mode === "polling" ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-800"}`}>● {mode === "live" ? "متصل" : mode === "polling" ? "ضعيف" : "بدون إنترنت"}</span>
          {queue.length > 0 && <button className="rounded-full bg-violet-100 px-2.5 py-1 text-xs font-bold text-violet-800" onClick={flush}>⏳ {queue.length}</button>}
          <button className="btn-ghost !px-3" onClick={async () => { await fetch("/api/auth", { method: "DELETE" }); onOut(); }} aria-label="خروج">⎋</button>
        </div>
      </header>
      {live && <p className="rounded-xl bg-green-50 px-3 py-2 text-sm text-green-900 dark:bg-green-950 dark:text-green-200">📡 موقعك يُرسل للزبون كل 12 ثانية — يتوقف تلقائياً بعد التسليم.</p>}
      {live && <button className="btn-ghost w-full text-sm" onClick={() => setSim(!sim)}>{sim ? "⏹ إيقاف محاكاة الحركة" : "▶ محاكاة حركة GPS (للعرض)"}</button>}
      {toast && <p role="status" className="fixed inset-x-3 top-3 z-[2000] rounded-xl bg-slate-900 p-3 text-center font-semibold text-white shadow-lg">{toast}</p>}

      {current && <OrderCard o={current} big onAct={send} proof={proof} onSheet={(kind) => setSheet({ kind, o: current })} />}

      {upcoming.length > 0 && <h2 className="pt-2 text-lg font-bold">القادمة ({upcoming.length})</h2>}
      {upcoming.map((o) => <OrderCard key={o.id} o={o} onAct={send} proof={proof} onSheet={(kind) => setSheet({ kind, o })} />)}

      <section className="card">
        <h2 className="mb-1 text-lg font-bold">💵 النقد اليوم</h2>
        <div className="flex justify-between"><span className="muted">المجموع المحصّل</span><b>{money(snap.cash.collected)}</b></div>
        <div className="flex justify-between"><span className="muted">سُلّم للمتجر</span><b>{money(snap.cash.handedOver)}</b></div>
        <div className="flex justify-between text-warn"><span>المتبقي معي</span><b>{money(Math.max(0, toHand))}</b></div>
        {toHand > 0 && <button className="btn-primary mt-3 w-full" onClick={async () => { if (confirm(`تأكيد تسليم ${money(snap.cash.collected)} للمتجر؟`)) { if (await send({ action: "handover", orderId: orders[0]?.id, amount: snap.cash.collected })) flash("تم تسجيل التسليم — بانتظار تأكيد المتجر"); } }}>سلّمت النقد للمتجر</button>}
        <p className="mt-2 text-xs muted">المنصة تسجّل فقط ولا تحتفظ بأي أموال. يجب أن يؤكد الطرفان.</p>
      </section>

      {finished.length > 0 && <details className="card"><summary className="cursor-pointer text-lg font-bold">المنتهية ({finished.length})</summary>
        <ul className="mt-2 space-y-2">{finished.map((o) => <li key={o.id} className="flex items-center justify-between gap-2"><span>{o.customerName} <span className="muted text-sm">· {o.ref}</span></span>
          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_COLOR[o.status]}`}>{STATUS_AR[o.status]}{o.failReason ? ` — ${FAIL_AR[o.failReason]}` : ""}</span></li>)}</ul></details>}

      {sheet?.kind === "deliver" && <DeliverSheet o={sheet.o} proof={proof} onClose={() => setSheet(null)} onDone={async (b) => { if (await send({ action: "deliver", orderId: sheet.o.id, ...b })) { setSheet(null); flash("تم التسليم ✅"); } }} />}
      {sheet?.kind === "fail" && <Sheet title="سبب فشل التسليم" onClose={() => setSheet(null)}>
        <div className="grid gap-2">{FAIL_REASONS.map((r) => <button key={r} className="btn-ghost !min-h-[56px] text-lg" onClick={async () => { if (await send({ action: "fail", orderId: sheet.o.id, reason: r })) setSheet(null); }}>{FAIL_AR[r]}</button>)}</div></Sheet>}
    </main>
  );
}

function OrderCard({ o, big, onAct, proof, onSheet }: { o: O; big?: boolean; onAct: (b: Record<string, unknown>) => Promise<boolean>; proof: Proof; onSheet: (k: "deliver" | "fail") => void }) {
  const live = o.status === "out_for_delivery" || o.status === "arriving";
  const B = "btn-primary !min-h-[60px] w-full text-xl";
  return (
    <article className={`card ${big ? "border-2 border-accent" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div><div className="text-sm muted">وقفة {o.stopSeq + 1} · {o.shop} · {o.ref}</div><h3 className="text-xl font-bold">{o.customerName}</h3></div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_COLOR[o.status]}`}>{STATUS_AR[o.status]}</span>
      </div>
      <p className="mt-1">{o.address}</p><p className="muted">📍 {o.landmark}</p>
      {o.voiceAudio && <audio controls preload="none" src={`/api/courier/voice?order=${o.id}`} className="mt-2 w-full" aria-label="ملاحظة صوتية من الزبون" />}
      <p className="mt-1 text-sm">{o.items.map((i) => `${i.name}${i.qty > 1 ? ` ×${i.qty}` : ""}`).join("، ")}</p>
      <p className="mt-1 font-bold text-warn">💵 {money(o.total)} نقداً</p>
      <div className="mt-3 grid gap-2">
        {o.status === "created" && <p className="rounded-xl bg-slate-100 p-3 text-center muted dark:bg-slate-800">بانتظار تأكيد الزبون</p>}
        {o.status === "confirmed" && <button className={B} onClick={async () => { const p = await proof(o.id, "pickup"); if (p) onAct({ action: "pickup", orderId: o.id, ...p }); }}>📸 استلمت من المتجر</button>}
        {o.status === "picked_up" && <><button className={B} onClick={() => onAct({ action: "hub", orderId: o.id })}>🏭 وصلت المركز</button><button className="btn-ghost !min-h-[52px]" onClick={() => onAct({ action: "start", orderId: o.id })}>🛵 ابدأ التوصيل مباشرة</button></>}
        {o.status === "at_hub" && <button className={B} onClick={() => onAct({ action: "start", orderId: o.id })}>🛵 ابدأ التوصيل</button>}
        {live && <>
          <div className="grid grid-cols-2 gap-2">
            <a className="btn-ghost !min-h-[56px]" href={`/api/courier/call?order=${o.id}`}>📞 اتصل بالزبون</a>
            <a className="btn-ghost !min-h-[56px]" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.address + " " + o.landmark)}`}>🧭 الاتجاهات</a>
          </div>
          {o.status === "out_for_delivery" && <button className="btn-ghost !min-h-[56px]" onClick={() => onAct({ action: "arrive", orderId: o.id })}>📍 وصلت</button>}
          <button className={B} onClick={() => onSheet("deliver")}>✅ تسليم</button>
          <button className="btn-ghost !min-h-[52px] text-bad" onClick={() => onSheet("fail")}>❌ فشل التسليم</button>
        </>}
      </div>
    </article>
  );
}

function DeliverSheet({ o, onClose, onDone, proof }: { o: O; onClose: () => void; onDone: (b: Record<string, unknown>) => void; proof: Proof }) {
  const [shot, setShot] = useState<Record<string, unknown> | null>(null);
  const [code, setCode] = useState(""), [cash, setCash] = useState(String(o.total)), [mode, setMode] = useState<"code" | "override">("code");
  async function override() {
    const ph = shot ?? (await proof(o.id, "delivery")); if (!ph) return;
    navigator.geolocation.getCurrentPosition((p) => onDone({ ...ph, lat: p.coords.latitude, lng: p.coords.longitude, cash: +cash }), () => alert("نحتاج إذن الموقع (GPS) لهذه الطريقة"), { enableHighAccuracy: true, timeout: 10000 });
  }
  return (
    <Sheet title="تأكيد التسليم" onClose={onClose}>
      <label className="block"><span className="mb-1 block font-semibold">رمز الزبون (4 أرقام)</span>
        <input className="input !min-h-[64px] text-center text-4xl font-black tracking-[.5em]" dir="ltr" inputMode="numeric" maxLength={4} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></label>
      <p className="mt-1 text-sm muted">محاولات متبقية: {o.attemptsLeft}</p>
      <label className="mt-3 block"><span className="mb-1 block font-semibold">المبلغ المستلم (د.ع)</span>
        <input className="input" inputMode="numeric" dir="ltr" value={cash} onChange={(e) => setCash(e.target.value.replace(/\D/g, ""))} /></label>
      <button className="btn-primary mt-4 w-full text-lg" disabled={code.length !== 4} onClick={() => onDone({ code, cash: +cash, ...(shot ?? {}) })}>تأكيد التسليم</button>
      <button className="btn-ghost mt-2 w-full" onClick={async () => { const p = await proof(o.id, "delivery"); if (p) setShot(p); }}>{shot ? "✅ تم رفع صورة التسليم (إعادة)" : "📷 صورة التسليم (اختياري)"}</button>
      {o.allowOverride && <button className="btn-ghost mt-2 w-full" onClick={override}>📸 بدون رمز: صورة + GPS (بتصريح المتجر)</button>}
    </Sheet>
  );
}
