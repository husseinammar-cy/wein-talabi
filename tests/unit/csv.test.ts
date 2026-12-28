import { describe, it, expect } from "vitest";
import { parseCsv, parseItems } from "@/lib/csv";
describe("csv", () => {
  it("handles quotes, commas and arabic", () => {
    const r = parseCsv('name,phone\n"علي, الجبوري",07701234567\nسارة,07709999999\n');
    expect(r).toEqual([["name", "phone"], ["علي, الجبوري", "07701234567"], ["سارة", "07709999999"]]);
  });
  it("parses items with quantities", () => {
    expect(parseItems("عباية x2; وشاح")).toEqual([{ name: "عباية", qty: 2 }, { name: "وشاح", qty: 1 }]);
  });
});
