import { describe, expect, it } from "vitest";
import { freeGridSlots, nextWeekStart, parseRanges, parseSchedule, scheduleTemplate, spokenTime } from "./schedule";

describe("nextWeekStart", () => {
  it("returns the Monday after the current week", () => {
    expect(nextWeekStart("2026-12-16")).toBe("2026-12-21"); // Wed
    expect(nextWeekStart("2026-12-20")).toBe("2026-12-21"); // Sun
    expect(nextWeekStart("2026-12-21")).toBe("2026-12-28"); // Mon
  });
});

describe("parseRanges", () => {
  it("parses ranges and off days", () => {
    expect(parseRanges("9-13, 15-19")).toEqual({ ranges: [[540, 780], [900, 1140]] });
    expect(parseRanges("od 9:30 do 12")).toEqual({ ranges: [[570, 720]] });
    expect(parseRanges("prost")).toEqual({ ranges: [] });
    expect(parseRanges("-")).toEqual({ ranges: [] });
  });
  it("rejects bad input", () => {
    expect("error" in parseRanges("zjutraj")).toBe(true);
    expect("error" in parseRanges("13-9")).toBe(true);
    expect("error" in parseRanges("5-9")).toBe(true);
  });
});

describe("parseSchedule", () => {
  it("parses a filled template", () => {
    const t = scheduleTemplate("2026-12-21").replace("Pon 21.12.:", "Pon 21.12.: 9-13, 15-19").replace("Tor 22.12.:", "Tor 22.12.: prost");
    const p = parseSchedule(t, "2026-12-28")!;
    expect(p.monday).toBe("2026-12-21");
    expect(p.days).toEqual({ "2026-12-21": [[540, 780], [900, 1140]], "2026-12-22": [] });
    expect(p.missing).toEqual(["2026-12-23", "2026-12-24", "2026-12-25"]);
    expect(p.errors).toEqual([]);
  });
  it("returns null for other text and reports bad lines", () => {
    expect(parseSchedule("živjo", "2026-12-21")).toBeNull();
    const p = parseSchedule("#urnik\nsre: zjutraj\nblabla", "2026-12-21")!;
    expect(p.errors.length).toBe(2);
  });
});

describe("freeGridSlots", () => {
  it("keeps grid times inside hours and 2 h away from appointments", () => {
    expect(freeGridSlots([[540, 1140]], [])).toEqual([540, 660, 780, 900, 1020, 1140]);
    expect(freeGridSlots([[540, 780], [900, 1140]], [{ start: 600 }])).toEqual([780, 900, 1020, 1140]);
    expect(freeGridSlots([], [])).toEqual([]);
  });
});

describe("spokenTime", () => {
  it("speaks grid hours", () => {
    expect(spokenTime(540)).toBe("ob devetih zjutraj");
    expect(spokenTime(1020)).toBe("ob petih popoldne");
    expect(spokenTime(1140)).toBe("ob sedmih zvečer");
  });
});
