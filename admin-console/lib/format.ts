/** "3m ago", falling back to whole days once it's been more than a day. Callers should still
 * show the exact timestamp somewhere (a `title` attribute is enough) — relative time is a
 * scanning aid, not a replacement for the real value. */
export function relativeTime(iso: string): string {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** A 24-char Mongo ObjectId (or anything else that long and hex-ish) reads as noise inline —
 * shorten it to the fragment a human would actually use to spot-check against a full id
 * shown elsewhere. */
export function shortenId(value: string): string {
  return /^[a-f0-9]{24}$/i.test(value) ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
}

/** amountMinor is the smallest currency unit (paise for INR). Indian digit grouping, and the
 * paise only when there are any — "₹1,500", "₹12.50". */
export const formatMinor = (amountMinor: number, currency: string) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: amountMinor % 100 ? 2 : 0,
  }).format(amountMinor / 100);

export const currencySymbol = (currency: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency }).formatToParts(0).find((p) => p.type === "currency")
    ?.value ?? currency;
