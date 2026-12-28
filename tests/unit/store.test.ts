import { describe, it, expect, beforeEach } from "vitest";
import { S, resetDemo, shopSnapshot, courierSnapshot, publicView, byToken, verifyCode, parseLatLng, rateLimit, setStatus } from "@/lib/store";

beforeEach(() => { resetDemo(); S().cfg.autopilot = false; });

describe("tenant isolation (mirrors the RLS policies)", () => {
  it("a shop only ever sees its own orders", () => {
    const st = S();
    const a = shopSnapshot("s-layla"), b = shopSnapshot("s-tech");
    const idsA = new Set(a.orders.map((o) => o.id)), idsB = new Set(b.orders.map((o) => o.id));
    expect(a.orders.length + b.orders.length).toBe(st.orders.length);
    for (const id of idsA) expect(idsB.has(id)).toBe(false);
    for (const o of a.orders) expect(st.orders.find((x) => x.id === o.id)!.shopId).toBe("s-layla");
  });
  it("a courier sees only their own orders and never the customer phone", () => {
    const snap = courierSnapshot("c-1");
    expect(snap.orders.length).toBeGreaterThan(0);
    const raw = JSON.stringify(snap);
    for (const o of S().orders) expect(raw).not.toContain(o.phone);
    for (const o of snap.orders) expect(S().orders.find((x) => x.id === o.id)!.courierId).toBe("c-1");
  });
});

describe("public tracking page", () => {
  it("rejects malformed tokens, accepts the real one", () => {
    expect(byToken("123")).toBeUndefined();
    expect(byToken("g".repeat(48))).toBeUndefined();
    const o = S().orders[0];
    expect(o.token).toMatch(/^[0-9a-f]{48}$/);          // 192-bit
    expect(byToken(o.token)).toBe(o);
  });
  it("exposes courier location + code ONLY while out for delivery", () => {
    const st = S();
    const o = st.orders.find((x) => x.status === "at_hub")!;
    expect(publicView(o).courier).toBeUndefined();
    expect(publicView(o).code).toBeUndefined();
    setStatus(o, "out_for_delivery", "courier:x");
    expect(publicView(o).courier).toBeDefined();
    expect(publicView(o).code).toMatch(/^\d{4}$/);
    setStatus(o, "delivered", "courier:x");
    expect(publicView(o).courier).toBeUndefined();
    expect(publicView(o).code).toBeUndefined();
  });
  it("never leaks the phone", () => {
    for (const o of S().orders.slice(0, 10)) expect(JSON.stringify(publicView(o))).not.toContain(o.phone);
  });
});

describe("handover code", () => {
  it("accepts the right code, counts bad ones and locks after 5", () => {
    const o = S().orders.find((x) => x.status === "at_hub")!;
    const wrong = o.code === "0000" ? "1111" : "0000";
    expect(verifyCode(o, wrong)).toBe("bad");
    expect(verifyCode(o, wrong)).toBe("bad");
    expect(verifyCode(o, wrong)).toBe("bad");
    expect(verifyCode(o, wrong)).toBe("bad");
    expect(verifyCode(o, wrong)).toBe("locked");          // 5th failure
    expect(verifyCode(o, o.code)).toBe("locked");          // even the right code is refused now
  });
  it("expires", () => {
    const o = S().orders.find((x) => x.status === "at_hub")!;
    o.codeExpiresAt = Date.now() - 1;
    expect(verifyCode(o, o.code)).toBe("expired");
  });
  it("stores only a hash", () => {
    const o = S().orders[0];
    expect(o.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(o.codeHash).not.toContain(o.code);
  });
});

describe("misc", () => {
  it("parses a Google Maps link", () => { expect(parseLatLng("https://maps.google.com/?q=33.3152,44.3661")).toEqual({ lat: 33.3152, lng: 44.3661 }); });
  it("rejects coordinates outside Iraq", () => { expect(parseLatLng("48.85,2.35")).toBeNull(); });
  it("rate limiter blocks bursts", () => {
    let blocked = 0; for (let i = 0; i < 15; i++) if (!rateLimit("t-key", 10, 60_000)) blocked++;
    expect(blocked).toBe(5);
  });
});
