import { describe, it, expect } from "vitest";
import { computeEta } from "@/lib/eta";
import { distanceKm, along } from "@/lib/geo";

const now = new Date("2026-01-01T10:00:00Z");

describe("computeEta", () => {
  it("is deterministic (pure)", () => {
    const a = computeEta({ stopsBefore: 3, avgMinPerStop: 8, distanceKm: 4, now });
    const b = computeEta({ stopsBefore: 3, avgMinPerStop: 8, distanceKm: 4, now });
    expect(a).toEqual(b);
  });
  it("matches the formula: 3×8 + 4km@20kmh=12 → mid 36 min", () => {
    const r = computeEta({ stopsBefore: 3, avgMinPerStop: 8, distanceKm: 4, now });
    expect(r.midMin).toBe(36);
    const fromMin = (r.from.getTime() - now.getTime()) / 60000;
    const toMin = (r.to.getTime() - now.getTime()) / 60000;
    expect(fromMin).toBeLessThanOrEqual(36 * 0.8);   // widened −20%
    expect(toMin).toBeGreaterThanOrEqual(36 * 1.2);  // widened +20%
  });
  it("always a range, never a single minute, even at 0 stops/0 km", () => {
    const r = computeEta({ stopsBefore: 0, avgMinPerStop: 8, distanceKm: 0, now });
    expect(r.to.getTime() - r.from.getTime()).toBeGreaterThanOrEqual(10 * 60000);
  });
  it("more stops → later ETA", () => {
    const a = computeEta({ stopsBefore: 1, avgMinPerStop: 8, distanceKm: 3, now });
    const b = computeEta({ stopsBefore: 5, avgMinPerStop: 8, distanceKm: 3, now });
    expect(b.to.getTime()).toBeGreaterThan(a.to.getTime());
  });
  it("larger distance → later ETA", () => {
    const a = computeEta({ stopsBefore: 0, avgMinPerStop: 8, distanceKm: 1, now });
    const b = computeEta({ stopsBefore: 0, avgMinPerStop: 8, distanceKm: 10, now });
    expect(b.to.getTime()).toBeGreaterThan(a.to.getTime());
  });
  it("rounds to 5-minute marks", () => {
    const r = computeEta({ stopsBefore: 2, avgMinPerStop: 7, distanceKm: 2.3, now });
    expect(r.from.getTime() % 300000).toBe(0);
    expect(r.to.getTime() % 300000).toBe(0);
  });
  it("clamps bad input", () => {
    const r = computeEta({ stopsBefore: -4, avgMinPerStop: -1, distanceKm: -9, now });
    expect(r.to.getTime()).toBeGreaterThan(r.from.getTime());
  });
});

describe("geo", () => {
  it("haversine ~ Karrada→Mansour ≈ 6-8 km", () => {
    const d = distanceKm({ lat: 33.3, lng: 44.43 }, { lat: 33.32, lng: 44.35 });
    expect(d).toBeGreaterThan(6); expect(d).toBeLessThan(9);
  });
  it("along() hits endpoints and midpoint", () => {
    const p = [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }];
    expect(along(p, 0)).toEqual(p[0]);
    expect(along(p, 1)).toEqual(p[1]);
    expect(along(p, 0.5).lng).toBeCloseTo(0.5, 5);
  });
});
