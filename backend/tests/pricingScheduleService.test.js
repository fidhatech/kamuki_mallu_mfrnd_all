import { describe, it, expect } from "@jest/globals";
import { validateTimeSlots, resolveRate } from "../src/services/pricingScheduleService.js";
import { AppError } from "../src/utils/AppError.js";

describe("validateTimeSlots", () => {
  it("accepts an empty array", () => {
    expect(validateTimeSlots([])).toEqual([]);
  });

  it("accepts a valid non-overlapping set and sorts it", () => {
    const result = validateTimeSlots([
      { startMinute: 600, endMinute: 720, videoPerMinute: 20 },
      { startMinute: 0, endMinute: 600, audioPerMinute: 5 },
    ]);
    expect(result.map((s) => s.startMinute)).toEqual([0, 600]);
  });

  it("allows adjacent slots (end === next start)", () => {
    expect(() =>
      validateTimeSlots([
        { startMinute: 0, endMinute: 600, audioPerMinute: 5 },
        { startMinute: 600, endMinute: 1440, audioPerMinute: 8 },
      ])
    ).not.toThrow();
  });

  it("rejects overlapping slots", () => {
    expect(() =>
      validateTimeSlots([
        { startMinute: 0, endMinute: 700, audioPerMinute: 5 },
        { startMinute: 600, endMinute: 1440, audioPerMinute: 8 },
      ])
    ).toThrow(AppError);
  });

  it("rejects startMinute >= endMinute", () => {
    expect(() => validateTimeSlots([{ startMinute: 700, endMinute: 700 }])).toThrow(AppError);
    expect(() => validateTimeSlots([{ startMinute: 800, endMinute: 700 }])).toThrow(AppError);
  });

  it("rejects out-of-range minutes", () => {
    expect(() => validateTimeSlots([{ startMinute: -1, endMinute: 100 }])).toThrow(AppError);
    expect(() => validateTimeSlots([{ startMinute: 0, endMinute: 1441 }])).toThrow(AppError);
  });

  it("rejects a fractional or negative slot rate", () => {
    expect(() =>
      validateTimeSlots([{ startMinute: 0, endMinute: 100, audioPerMinute: 2.5 }])
    ).toThrow(AppError);
    expect(() =>
      validateTimeSlots([{ startMinute: 0, endMinute: 100, videoPerMinute: -1 }])
    ).toThrow(AppError);
  });

  it("rejects a non-array", () => {
    expect(() => validateTimeSlots("nope")).toThrow(AppError);
    expect(() => validateTimeSlots(undefined)).toThrow(AppError);
  });
});

describe("resolveRate", () => {
  const profile = {
    pricing: {
      audioPerMinute: 10,
      videoPerMinute: 10,
      chatPerMinute: 10,
      timeSlots: [
        { startMinute: 600, endMinute: 720, videoPerMinute: 25 }, // 10:00-12:00 UTC
      ],
    },
  };

  it("returns the slot rate inside the window", () => {
    const at = new Date(Date.UTC(2026, 0, 1, 10, 30)); // 10:30 UTC
    expect(resolveRate(profile, "videoPerMinute", at)).toBe(25);
  });

  it("returns the base rate outside the window", () => {
    const at = new Date(Date.UTC(2026, 0, 1, 13, 0)); // 13:00 UTC
    expect(resolveRate(profile, "videoPerMinute", at)).toBe(10);
  });

  it("returns the base rate for a stream the slot didn't override", () => {
    const at = new Date(Date.UTC(2026, 0, 1, 10, 30));
    expect(resolveRate(profile, "audioPerMinute", at)).toBe(10);
  });

  it("is inclusive of startMinute and exclusive of endMinute", () => {
    const atStart = new Date(Date.UTC(2026, 0, 1, 10, 0)); // exactly 10:00
    const atEnd = new Date(Date.UTC(2026, 0, 1, 12, 0)); // exactly 12:00
    expect(resolveRate(profile, "videoPerMinute", atStart)).toBe(25);
    expect(resolveRate(profile, "videoPerMinute", atEnd)).toBe(10);
  });

  it("falls back to the base rate when there are no slots at all", () => {
    const bare = { pricing: { audioPerMinute: 7, timeSlots: [] } };
    expect(resolveRate(bare, "audioPerMinute", new Date())).toBe(7);
  });
});
