import {
  Banknote,
  BellRing,
  KeyRound,
  LogIn,
  ScrollText,
  ShieldCheck,
  UserCog,
  Wallet,
  type LucideIcon,
} from "lucide-react";

const ACTION_LABELS: Record<string, string> = {
  admin_login: "Admin signed in",
  bypass_login: "Signed in with a bypass number",
  bypass_created: "Bypass number created",
  bypass_updated: "Bypass number updated",
  bypass_deleted: "Bypass number deleted",
  admin_bootstrapped: "Admin account created",
  admin_override_creator: "Creator overridden",
  admin_update_platform_pricing: "Platform pricing changed",
  admin_razorpay_mode_change: "Payment mode switched",
  admin_topup_refund: "Top-up refunded",
  admin_coin_settings_change: "Coin value or packs changed",
  admin_bonus_settings_change: "Welcome bonus changed",
  admin_coin_grant: "Coins given",
  admin_coin_deduct: "Coins removed",
  admin_payout_send: "Payout sent",
  admin_payout_reject: "Payout rejected",
  admin_payout_reconcile: "Payout reconciled",
  admin_payout_provider_change: "Payout provider switched",
  admin_payout_policy_change: "Payout policy updated",
  admin_test_push: "Test notification sent",
  admin_device_removed: "Push device removed",
};

/** Falls back to a title-cased version of the raw action so a new action type introduced
 * later never renders as a blank or an error — just less polished until this map catches up. */
export function humanizeAction(action: string): string {
  return ACTION_LABELS[action] ?? action.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export const KNOWN_ACTIONS = Object.keys(ACTION_LABELS);

/** One glyph per area of the product, so a scan down the timeline reads by kind before words.
 * Sign-ins get the rose dot: they're the entries a security review looks for first. */
export function iconFor(action: string): { icon: LucideIcon; tone: string } {
  if (action === "admin_login" || action === "bypass_login") return { icon: LogIn, tone: "bg-primary text-primary-foreground" };
  if (action.startsWith("bypass_")) return { icon: KeyRound, tone: "bg-muted text-foreground" };
  if (action.startsWith("admin_payout")) return { icon: Banknote, tone: "bg-muted text-foreground" };
  if (action.includes("razorpay") || action.includes("topup")) return { icon: Wallet, tone: "bg-muted text-foreground" };
  if (action.includes("push") || action.includes("device")) return { icon: BellRing, tone: "bg-muted text-foreground" };
  if (action.includes("creator")) return { icon: UserCog, tone: "bg-muted text-foreground" };
  if (action === "admin_bootstrapped") return { icon: ShieldCheck, tone: "bg-muted text-foreground" };
  return { icon: ScrollText, tone: "bg-muted text-foreground" };
}
