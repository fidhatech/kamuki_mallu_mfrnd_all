"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/utils";

/**
 * A ledger reads spend as a printed bar, not a SaaS gradient tile — a thin rose
 * (`--ring`, this console's one reserved signal color) fill scaled against the largest
 * figure on the current page/leaderboard. Reused everywhere a spend or earnings column
 * needs to read as a comparison, not just a number: the Users page, the Creators
 * leaderboard, and a creator's Subscribers tab.
 */
export function SpendBar({ value, max, className }: { value: number; max: number; className?: string }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <div className={cn("h-1 w-full max-w-28 overflow-hidden rounded-full bg-muted", className)}>
      {/* Grows in on first paint, then follows the value as the list re-polls. */}
      <motion.div
        className="h-full rounded-full bg-ring"
        initial={{ width: 0 }}
        animate={{ width: `${pct}%` }}
        transition={{ duration: 0.6, ease: "easeOut" }}
      />
    </div>
  );
}

/**
 * Rank #1 on a leaderboard should not read at the same weight as #50 — the whole point of
 * a leaderboard view (vs. a re-sorted list) is that position carries visual meaning. Shared
 * by every ranked surface (Users top-spenders, Creators earnings/wallet, a creator's top
 * subscribers) so the decay curve is the same idea everywhere.
 */
export function rankClass(rank: number): string {
  if (rank === 1) return "text-base font-semibold text-foreground";
  if (rank <= 3) return "text-sm font-semibold text-foreground";
  if (rank <= 10) return "text-sm font-medium text-muted-foreground";
  return "text-xs text-muted-foreground";
}

/** The caption that replaces "Load more" in leaderboard mode — the semantics genuinely
 * differ (a fixed top-N snapshot vs. a scrollable list), so the copy should say so. */
export function LeaderboardCaption({ count, label }: { count: number; label: string }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="inline-block size-1.5 rounded-full bg-ring" aria-hidden />
      Top {count} by {label}
    </p>
  );
}
