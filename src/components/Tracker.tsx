"use client";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatClock } from "@/lib/eta";
import { money, useI18n, type Key, type Lang } from "@/lib/i18n";
import { useLive } from "@/lib/useLive";
import Sheet from "./Sheet";

const LiveMap = dynamic(() => import("./LiveMap"), { ssr: false, loading: () => <div className="skeleton h-72" /> });

type Ev = { status: string; ts: string; photo?: string; reason?: string };
type View = {
  status: string; shop: string; items: { name: string; qty: number }[]; amount: number; fee: number; total: number;
  etaFrom?: string; etaTo?: string; window?: { from: string; to: string }; failReason?: string;
  dest: { lat: number; lng: number; landmark: string }; courierName?: string; courier?: { lat: number; lng: number };
  route?: { lat: number; lng: number }[]; stopsBefore: number; code?: string; events: Ev[]; id: string; voiceNote: boolean;
};
const STEPS = ["created", "confirmed", "picked_up", "at_hub", "out_for_delivery", "arriving", "delivered"] as const;
const EXTRA = ["failed", "rescheduled", "returned"];
const locOf = (l: Lang) => (l === "en" ? "en-US" : "ar-IQ");

export default function Tracker({ token, initial }: { token: string; initial?: View | null }) {
  const { t, lang, setLang } = useI18n();
  const { data: v, mode, error } = useLive<View>(`/api/stream?kind=track&token=${token}`, `/api/track/${token}`, 4000, initial ?? null);
  const [sheet, setSheet] = useState<null | "resched" | "pin">(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function act(body: object) {
    setBusy(true); setMsg("");
    const r = await fetch(`/api/track/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) { setMsg((await r.json().catch(() => ({}))).error ?? "خطأ"); return false; }
    setSheet(null); return true;
  }

  if (error === 404) return <Shell {...{ t, lang, setLang }}><div className="card mt-10 text-center text-lg">{t("notFound")}</div></Shell>;
  if (!v) return <Shell {...{ t, lang, setLang }}><div className="space-y-3"><div className="skeleton h-40" /><div className="skeleton h-72" /><div className="skeleton h-48" /></div></Shell>;

  const live = v.status === "out_for_delivery" || v.status === "arriving";
  const done = v.status === "delivered";
  const bad = ["failed", "returned"].includes(v.status);
  const tone = done ? "bg-ok" : bad ? "bg-bad" : v.status === "rescheduled" ? "bg-violet-600" : live ? "bg-warn" : "bg-accent";
  const showEta = !!v.etaFrom && !done && !bad && v.status !== "rescheduled";
  const eta = showEta ? `${t("eta")} ${formatClock(v.etaFrom!, locOf(lang))} ${lang === "en" ? "and" : "و"} ${formatClock(v.etaTo!, locOf(lang))}` : null;
  const showStops = ["confirmed", "picked_up", "at_hub", "out_for_delivery", "arriving"].includes(v.status);

  return (
    <Shell {...{ t, lang, setLang }} mode={mode}>
      {/* 1 — status + ETA range */}
      <section className={`${tone} rounded-3xl p-5 text-white shadow-lg`} aria-live="polite">
        <div className="text-sm opacity-90">{v.shop} · {v.id}</div>
        <h1 className="mt-1 text-3xl font-extrabold leading-tight">{t(`s_${v.status}` as Key)}</h1>
        {eta && <p className="mt-2 text-xl font-semibold">{eta}</p>}
        {v.status === "rescheduled" && v.window && <p className="mt-2 text-lg">{t("rescheduledFor")}: {new Date(v.window.from).toLocaleDateString(locOf(lang), { weekday: "long", day: "numeric", month: "short", timeZone: "Asia/Baghdad" })} · {formatClock(v.window.from, locOf(lang))} – {formatClock(v.window.to, locOf(lang))}</p>}
        {bad && v.failReason && <p className="mt-2 text-lg">{t("reason")}: {t(`f_${v.failReason}` as Key)}</p>}
        {live && v.courierName && <p className="mt-1 opacity-95">{t("courierSoon", { n: v.courierName })}</p>}
      </section>

      {/* 2 — live map, courier shown ONLY when out_for_delivery */}
      <section className="mt-4" aria-label="map">
        {live && v.courier ? (
          <LiveMap className="h-72"
            markers={[{ id: "home", pos: v.dest, kind: "home", label: t("yourPlace") }, { id: "courier", pos: v.courier, kind: "courier", label: t("courier"), smooth: true }]}
            route={v.route && v.route.length > 1 ? v.route : [v.courier, v.dest]} />
        ) : (
          <div className="card flex h-32 items-center justify-center text-center muted">🗺️ {t("mapOnlyLive")}</div>
        )}
      </section>

      {/* 3 — stops before you */}
      {showStops && <StopsStrip n={v.stopsBefore} t={t} />}

      {/* actions */}
      <section className="mt-4 grid gap-3">
        {v.status === "created" && (
          <div className="card border-accent"><p className="mb-3 muted">{t("confirmHint")}</p>
            <button className="btn-primary w-full text-lg" disabled={busy} onClick={() => act({ action: "confirm" })}>{t("confirm")}</button></div>
        )}
        {live && v.code && (
          <div className="card text-center">
            <div className="muted">{t("code")}</div>
            <div className="my-2 text-5xl font-black tracking-[.4em] text-accent" dir="ltr" aria-label={t("code")}>{v.code}</div>
            <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200">⚠️ {t("codeWarn")}</p>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          {live && <a className="btn-primary col-span-2 text-lg" href={`/api/call/${token}`}>📞 {t("call")}</a>}
          {!["delivered", "returned", "out_for_delivery", "arriving"].includes(v.status) && <>
            <button className="btn-ghost" onClick={() => setSheet("resched")}>🗓️ {t("reschedule")}</button>
            <button className="btn-ghost" onClick={() => setSheet("pin")}>📍 {t("adjustPin")}</button>
          </>}
        </div>
        {msg && <p role="alert" className="text-bad">{msg}</p>}
      </section>

      {/* 4 — timeline */}
      <Timeline v={v} t={t} lang={lang} />

      {/* 5 — summary */}
      <section className="card mt-4">
        <h2 className="mb-2 text-lg font-bold">{t("summary")}</h2>
        <dl className="space-y-1.5">
          <Row k={t("shop")} v={v.shop} />
          <Row k={t("items")} v={v.items.map((i) => `${i.name}${i.qty > 1 ? ` ×${i.qty}` : ""}`).join("، ")} />
          <Row k={t("fee")} v={money(v.fee, lang)} />
          <Row k={t("cod")} v="" />
        </dl>
        <div className="mt-3 flex items-center justify-between rounded-xl bg-accent-soft p-3 text-accent-dark dark:bg-emerald-950 dark:text-emerald-200">
          <span className="font-semibold">{t("total")}</span><span className="text-2xl font-extrabold">{money(done ? 0 : v.total, lang)}</span>
        </div>
      </section>

      {sheet === "resched" && <Resched t={t} lang={lang} busy={busy} onClose={() => setSheet(null)} onPick={(from, to) => act({ action: "reschedule", from, to })} msg={msg} />}
      {sheet === "pin" && <PinSheet t={t} v={v} busy={busy} onClose={() => setSheet(null)} onSave={async (p) => { const { voiceBlob, ...rest } = p; if (await act({ action: "pin", ...rest }) && voiceBlob) { const r = await fetch(`/api/track/${token}/voice`, { method: "POST", headers: { "content-type": voiceBlob.type.split(";")[0] || "audio/webm" }, body: voiceBlob }); if (!r.ok) setMsg((await r.json().catch(() => ({}))).error ?? "تعذّر رفع التسجيل الصوتي"); } }} />}
    </Shell>
  );
}

function Shell({ children, t, lang, setLang, mode }: { children: React.ReactNode; t: (k: Key) => string; lang: Lang; setLang: (l: Lang) => void; mode?: string }) {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);
  return (
    <main className="mx-auto max-w-lg px-3 pb-16 pt-3">
      <header className="mb-3 flex items-center justify-between">
        <div className="text-xl font-extrabold text-accent">📍 {t("title")}</div>
        <div className="flex items-center gap-2">
          {mode && <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${mode === "live" ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-900"}`} title={mode === "polling" ? t("polling") : undefined}>
            ● {mode === "live" ? t("live") : mode === "polling" ? t("polling").split("—")[0] : t("offline")}</span>}
          <select aria-label={t("lang")} value={lang} onChange={(e) => setLang(e.target.value as Lang)} className="input !min-h-[44px] !w-auto !py-1 text-sm">
            <option value="ar">العربية</option><option value="ckb">کوردی</option><option value="en">English</option></select>
          <button className="btn-ghost !min-w-[44px] !px-2" aria-label={t("dark")} onClick={() => { const d = !dark; setDark(d); document.documentElement.classList.toggle("dark", d); localStorage.setItem("wt_theme", d ? "dark" : "light"); }}>{dark ? "☀️" : "🌙"}</button>
        </div>
      </header>
      {mode === "polling" && <p className="mb-2 text-center text-sm text-warn">{t("polling")}</p>}
      {children}
    </main>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between gap-3"><dt className="muted">{k}</dt><dd className="text-end font-medium">{v}</dd></div>;

function StopsStrip({ n, t }: { n: number; t: (k: Key, v?: Record<string, string | number>) => string }) {
  const dots = Math.min(n, 8);
  return (
    <section className="card mt-4" aria-label={t("stopsBefore", { n })}>
      <div className="mb-3 text-lg font-bold">{n === 0 ? t("stopsNext") : n === 1 ? t("stopsOne") : t("stopsBefore", { n })}</div>
      <div className="flex items-center gap-2" aria-hidden>
        {Array.from({ length: dots }).map((_, i) => (
          <span key={i} className="h-3 flex-1 rounded-full bg-amber-400" style={{ animation: `pulseRing 1.6s ${i * 0.18}s infinite`, opacity: 0.55 + (i / Math.max(1, dots)) * 0.45 }} />
        ))}
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-lg text-white">🏠</span>
      </div>
    </section>
  );
}

function Timeline({ v, t, lang }: { v: View; t: (k: Key) => string; lang: Lang }) {
  const rows = useMemo(() => {
    const at = new Map<string, Ev>();
    v.events.forEach((e) => at.set(e.status, e));
    const out = STEPS.map((s) => ({ s: s as string, ev: at.get(s) }));
    const extras = v.events.filter((e) => EXTRA.includes(e.status)).map((e) => ({ s: e.status, ev: e }));
    return [...out, ...extras];
  }, [v.events]);
  const lastReached = rows.reduce((m, r, i) => (r.ev ? i : m), -1);
  return (
    <section className="card mt-4">
      <h2 className="mb-3 text-lg font-bold">{t("timeline")}</h2>
      <ol>
        {rows.map((r, i) => {
          const past = !!r.ev && i < lastReached, cur = i === lastReached, bad = r.s === "failed" || r.s === "returned";
          const fin = cur && v.status === "delivered";
          const color = bad ? "bg-bad" : r.s === "rescheduled" ? "bg-violet-600" : cur && !fin ? "bg-warn" : "bg-ok";
          return (
            <li key={r.s + i} className="relative flex gap-3 pb-5 last:pb-0">
              {i < rows.length - 1 && <span className={`absolute start-[13px] top-7 h-[calc(100%-1.75rem)] w-0.5 ${past ? "bg-ok" : ""}`} style={past ? undefined : { background: "var(--line)" }} />}
              <span className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs text-white ${r.ev ? color : ""} ${cur && !fin && !bad ? "animate-pulseRing" : ""}`} style={r.ev ? undefined : { background: "var(--line)" }}>{r.ev ? (bad ? "✕" : "✓") : ""}</span>
              <div className={`flex-1 ${r.ev ? "" : "opacity-45"}`}>
                <div className="flex justify-between gap-2"><span className={`font-semibold ${cur ? "text-base" : ""}`}>{t(`s_${r.s}` as Key)}</span>
                  {r.ev && <time className="muted text-sm" dir="ltr">{formatClock(r.ev.ts, locOf(lang))}</time>}</div>
                {r.ev?.reason && (bad ? <div className="text-sm text-bad">{t("reason")}: {(() => { const k = `f_${r.ev.reason}` as Key; const x = t(k); return x === k ? r.ev.reason : x; })()}</div> : null)}
                {r.ev?.photo && <img src={r.ev.photo} alt={t(`s_${r.s}` as Key)} width={160} height={100} loading="lazy" className="mt-2 rounded-xl border" style={{ borderColor: "var(--line)" }} />}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Resched({ t, lang, busy, onClose, onPick, msg }: { t: (k: Key) => string; lang: Lang; busy: boolean; onClose: () => void; onPick: (a: string, b: string) => void; msg: string }) {
  const b = new Date(Date.now() + 3 * 3600_000);
  const base = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate()) - 3 * 3600_000;
  const slots = [[9, 12, "morning"], [12, 16, "noon"], [16, 20, "evening"]] as const;
  return (
    <Sheet title={t("reschedule")} onClose={onClose}>
      <p className="mb-3 muted">{t("rescheduleHint")}</p>
      {[0, 1].map((d) => (
        <div key={d} className="mb-3"><div className="mb-1 font-semibold">{d ? t("tomorrow") : t("today")}</div>
          <div className="grid grid-cols-1 gap-2">
            {slots.map(([h1, h2, k]) => {
              const from = base + d * 86400_000 + h1 * 3600_000, to = base + d * 86400_000 + h2 * 3600_000;
              return <button key={k} disabled={busy || from < Date.now()} className="btn-ghost justify-between" onClick={() => onPick(new Date(from).toISOString(), new Date(to).toISOString())}>{t(k as Key)}<span aria-hidden>›</span></button>;
            })}
          </div></div>
      ))}
      {msg && <p role="alert" className="text-bad">{msg}</p>}
    </Sheet>
  );
}

function PinSheet({ t, v, busy, onClose, onSave }: { t: (k: Key) => string; v: View; busy: boolean; onClose: () => void; onSave: (p: { voiceBlob?: Blob | null; [k: string]: unknown }) => void }) {
  const [pos, setPos] = useState({ lat: v.dest.lat, lng: v.dest.lng });
  const [landmark, setLandmark] = useState(v.dest.landmark ?? "");
  const [rec, setRec] = useState<"idle" | "rec" | "done">("idle");
  const [mr, setMr] = useState<MediaRecorder | null>(null);
  const blob = useRef<Blob | null>(null);
  const canRec = typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
  async function toggle() {
    if (rec === "rec") { mr?.stop(); return; }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(s); setMr(r);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => { s.getTracks().forEach((x) => x.stop()); blob.current = new Blob(chunks, { type: r.mimeType || "audio/webm" }); setRec("done"); };
      r.start(); setRec("rec");
      setTimeout(() => r.state === "recording" && r.stop(), 30_000);
    } catch { setRec("idle"); }
  }
  return (
    <Sheet title={t("adjustPin")} onClose={onClose}>
      <p className="mb-2 muted">{t("dragPin")}</p>
      <LiveMap className="h-64" markers={[]} fit={false} pin={{ pos, onMove: setPos }} />
      <label className="mt-3 block"><span className="mb-1 block font-semibold">{t("landmark")}</span>
        <input className="input" value={landmark} maxLength={160} onChange={(e) => setLandmark(e.target.value)} /></label>
      {canRec && <button type="button" className="btn-ghost mt-3 w-full" onClick={toggle}>{rec === "rec" ? "⏹️ ..." : rec === "done" ? "✅ " : "🎙️ "}{t("voice")}</button>}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button className="btn-ghost" onClick={onClose}>{t("cancel")}</button>
        <button className="btn-primary" disabled={busy} onClick={() => onSave({ lat: pos.lat, lng: pos.lng, landmark, voiceNote: rec === "done", voiceBlob: rec === "done" ? blob.current : null })}>{t("save")}</button>
      </div>
    </Sheet>
  );
}
