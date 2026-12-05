import { describe, expect, it } from "vitest";
import { insightGridClass } from "@/lib/dashboard/insight-grid";

describe("insightGridClass (GH #505)", () => {
  it("never leaves an empty slot in a row on a wide screen", () => {
    expect(insightGridClass(1)).toBe("grid grid-cols-1 gap-5");
    expect(insightGridClass(2)).toContain("lg:grid-cols-2");
    expect(insightGridClass(3)).toContain("lg:grid-cols-3");
    expect(insightGridClass(4)).toContain("lg:grid-cols-2");
  });
});
