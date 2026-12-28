import { describe, expect, it } from "vitest";
import { messageFor } from "@/lib/jobs";
import { toE164 } from "@/lib/sms";

const n = { token: "a".repeat(48), name: "سارة", shop: "بوتيك ليلى", fail_reason: null as string | null };
describe("customer messages", () => {
  it("every trigger has a template, links carry the secret token, no phone numbers leak", () => {
    for (const t of ["created", "picked_up", "out_for_delivery", "three_away", "arriving", "failed", "rescheduled"]) {
      const m = messageFor({ ...n, trigger: t })!; expect(m).toContain("/t/" + n.token); expect(m).not.toMatch(/07\d{9}/);
    }
    expect(messageFor({ ...n, trigger: "delivered" })).toContain("بوتيك ليلى");
    expect(messageFor({ ...n, trigger: "nope" })).toBeNull();
  });
  it("failed message names the reason in Arabic", () => {
    expect(messageFor({ ...n, trigger: "failed", fail_reason: "no_answer" })).toMatch(/لم يرد|ما رد|رد/);
  });
  it("Iraqi numbers become E.164", () => {
    expect(toE164("07701234567")).toBe("+9647701234567");
    expect(toE164("+9647701234567")).toBe("+9647701234567");
  });
});
