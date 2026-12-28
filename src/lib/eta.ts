/**
 * ETA range for an order. PURE function — no clock, no IO (pass `now`).
 *
 *   mid  = stopsBefore × avgMinPerStop  +  distanceKm / cityKmh × 60
 *   range = mid × (1 ± 0.20), rounded outward to 5-minute clock marks
 * Never returns a single exact minute.
 */
export type EtaInput = {
  stopsBefore: number;     // orders the courier must finish before this one
  avgMinPerStop: number;   // zone average minutes per stop
  distanceKm: number;      // courier → customer pin
  now: Date;
  cityKmh?: number;        // typical Baghdad speed, default 20
  widen?: number;          // default 0.2
};
export type EtaRange = { from: Date; to: Date; midMin: number };

const STEP = 5 * 60_000;

export function computeEta(i: EtaInput): EtaRange {
  const speed = Math.max(5, i.cityKmh ?? 20);
  const widen = i.widen ?? 0.2;
  const stops = Math.max(0, Math.floor(i.stopsBefore));
  const travel = (Math.max(0, i.distanceKm) / speed) * 60;
  const mid = Math.max(1, stops * Math.max(0, i.avgMinPerStop) + travel);
  const t = i.now.getTime();
  const from = Math.floor((t + mid * (1 - widen) * 60_000) / STEP) * STEP;
  let to = Math.ceil((t + mid * (1 + widen) * 60_000) / STEP) * STEP;
  if (to - from < 2 * STEP) to = from + 2 * STEP;   // always a real range (>= 10 min), never one exact minute
  return { from: new Date(from), to: new Date(to), midMin: Math.round(mid) };
}

export function formatClock(d: Date | string, locale = "ar-IQ"): string {
  return new Date(d).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Baghdad" });
}
