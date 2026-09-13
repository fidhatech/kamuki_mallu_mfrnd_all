import { AppError } from "../utils/AppError.js";

export const MINUTES_PER_DAY = 1440;
const RATE_FIELDS = ["audioPerMinute", "videoPerMinute", "chatPerMinute"];

/**
 * Validates a creator's time-slot schedule and returns a normalized (sorted) copy. Slots are
 * the same every day (UTC minute-of-day, 0-1439 start / 1-1440 end) and must not overlap —
 * adjacency (one slot's endMinute equal to the next slot's startMinute) is fine.
 */
export const validateTimeSlots = (slots) => {
  if (!Array.isArray(slots)) {
    throw new AppError(400, "timeSlots must be an array");
  }

  const normalized = slots.map((slot, i) => {
    if (
      !Number.isInteger(slot?.startMinute) ||
      slot.startMinute < 0 ||
      slot.startMinute >= MINUTES_PER_DAY
    ) {
      throw new AppError(400, `timeSlots[${i}].startMinute must be an integer in [0, 1439]`);
    }
    if (
      !Number.isInteger(slot?.endMinute) ||
      slot.endMinute <= slot.startMinute ||
      slot.endMinute > MINUTES_PER_DAY
    ) {
      throw new AppError(
        400,
        `timeSlots[${i}].endMinute must be an integer greater than startMinute and at most 1440`
      );
    }

    const normalizedSlot = { startMinute: slot.startMinute, endMinute: slot.endMinute };
    for (const field of RATE_FIELDS) {
      if (slot[field] === undefined) continue;
      if (!Number.isInteger(slot[field]) || slot[field] < 0) {
        throw new AppError(400, `timeSlots[${i}].${field} must be a non-negative integer`);
      }
      normalizedSlot[field] = slot[field];
    }
    return normalizedSlot;
  });

  normalized.sort((a, b) => a.startMinute - b.startMinute);
  for (let i = 1; i < normalized.length; i += 1) {
    if (normalized[i].startMinute < normalized[i - 1].endMinute) {
      throw new AppError(400, "timeSlots must not overlap");
    }
  }

  return normalized;
};

/**
 * The rate for `field` that applies at `at` (defaults to now): whichever slot's window
 * contains the current UTC minute-of-day and overrides that field, else the creator's base
 * `pricing[field]`. Slots are validated non-overlapping, so at most one can match.
 */
export const resolveRate = (profile, field, at = new Date()) => {
  const minuteOfDay = at.getUTCHours() * 60 + at.getUTCMinutes();
  const slots = profile.pricing.timeSlots ?? [];
  const match = slots.find(
    (slot) =>
      minuteOfDay >= slot.startMinute && minuteOfDay < slot.endMinute && slot[field] !== undefined
  );
  return match ? match[field] : profile.pricing[field];
};
