"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import Link from "next/link";
import { Plus, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import { BorderBeam } from "./ui/border-beam";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { api } from "../lib/api";
import { cn } from "../lib/utils";
import type { CoinSettings } from "../lib/types";

// What users pay for coins, set the way it's sold: "₹100 buys 1200 coins". A pack either
// follows that ratio (rounded to the paisa, as the backend does, re-pricing live as it's typed)
// or carries its own price — a deal like ₹199 for 3600 coins. What creators are paid per coin is a separate setting on
// the Payouts page — shown here only so the margin between the two is always in view.

const MIN_PACK_MINOR = 100; // ₹1, the gateway minimum

const rupees = (minor: number) =>
  `₹${(minor / 100).toLocaleString("en-IN", { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** A pack's price at the rate — mirrors priceFor in backend topupService. */
const priceFor = (credits: number, rate: { amountMinor: number; credits: number }) =>
  Math.round((credits * rate.amountMinor) / rate.credits);

/** "1.5" → 150 paise; null when it isn't a positive amount with at most 2 decimals. */
const toMinor = (s: string): number | null => {
  if (!/^\d+(\.\d{1,2})?$/.test(s.trim())) return null;
  const minor = Math.round(Number(s) * 100);
  return minor >= 1 ? minor : null;
};

/** `price` is rupees as typed; "" means the pack follows the rate. */
type Pack = { id?: string; credits: number; price: string };

const packPrice = (p: Pack, rate: { amountMinor: number; credits: number } | null) =>
  p.price.trim() ? toMinor(p.price) : rate ? priceFor(p.credits, rate) : null;

export function CoinSettingsCard() {
  const [saved, setSaved] = useState<CoinSettings | null>(null);
  const [value, setValue] = useState("");
  const [rateCoins, setRateCoins] = useState("");
  const [packs, setPacks] = useState<Pack[]>([]);
  const [adding, setAdding] = useState("");
  const [addingPrice, setAddingPrice] = useState("");
  const [saving, setSaving] = useState(false);

  const adopt = (s: CoinSettings) => {
    setSaved(s);
    setValue(String(s.purchaseRate.amountMinor / 100));
    setRateCoins(String(s.purchaseRate.credits));
    setPacks(
      s.packages.map(({ id, credits, amountMinor, customPrice }) => ({
        id,
        credits,
        price: customPrice ? String(amountMinor / 100) : "",
      })),
    );
  };

  useEffect(() => {
    api.getCoinSettings().then((res) => {
      if (res.ok && res.data) adopt(res.data);
      else toast(res.error ?? "Couldn't load coin settings");
    });
  }, []);

  const minor = toMinor(value);
  const coinsPer = /^\d+$/.test(rateCoins) && Number(rateCoins) >= 1 ? Number(rateCoins) : null;
  const rate = minor !== null && coinsPer !== null ? { amountMinor: minor, credits: coinsPer } : null;
  const valueChanged =
    saved !== null &&
    (minor !== saved.purchaseRate.amountMinor || coinsPer !== saved.purchaseRate.credits);
  // Margin on the rate's own bundle (e.g. per 1,200 coins): what users pay for it minus what
  // creators are paid when they cash the same coins out.
  const creatorsGet =
    rate && saved ? Math.round((rate.credits * saved.withdrawalRate.amountMinor) / saved.withdrawalRate.credits) : null;
  const margin = rate && creatorsGet !== null ? rate.amountMinor - creatorsGet : null;
  const packsChanged = useMemo(
    () =>
      saved !== null &&
      JSON.stringify(packs.map((p) => [p.credits, p.price.trim() ? toMinor(p.price) : null])) !==
        JSON.stringify(saved.packages.map((p) => [p.credits, p.customPrice ? p.amountMinor : null])),
    [packs, saved],
  );
  const badPrice = packs.find((p) => p.price.trim() && toMinor(p.price) === null);
  const tooCheap = packs.filter((p) => {
    const price = packPrice(p, rate);
    return price !== null && price < MIN_PACK_MINOR;
  });
  const error =
    minor === null
      ? "Enter an amount in rupees, like 100 or 99.50"
      : coinsPer === null
        ? "Enter how many coins that buys"
      : packs.length === 0
        ? "Keep at least one pack"
        : badPrice
          ? `Enter a rupee price for the ${badPrice.credits}-coin pack, or leave it blank to use the rate`
        : tooCheap.length
          ? `The ${tooCheap[0].credits}-coin pack would cost under ₹1`
          : null;
  const dirty = valueChanged || packsChanged;

  const addPack = () => {
    const n = Number(adding);
    if (!Number.isInteger(n) || n < 1 || packs.length >= 12) return;
    setPacks((p) => [...p, { credits: n, price: addingPrice }].sort((a, b) => a.credits - b.credits));
    setAdding("");
    setAddingPrice("");
  };

  const save = async () => {
    if (error || !rate) return;
    setSaving(true);
    const res = await api.updateCoinSettings({
      ...(valueChanged ? { purchaseRate: rate } : {}),
      ...(packsChanged
        ? {
            packages: packs.map(({ id, credits, price }) => ({
              id,
              credits,
              ...(price.trim() ? { amountMinor: toMinor(price)! } : {}),
            })),
          }
        : {}),
    });
    setSaving(false);
    if (res.ok && res.data) {
      adopt(res.data);
      toast("Coin settings saved");
    } else {
      toast(res.error ?? "Couldn't save coin settings");
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <section className="relative overflow-hidden rounded-xl border border-border bg-card">
        {dirty && !error && <BorderBeam size={120} duration={7} className="opacity-80" />}
        <div className="grid gap-6 p-5 lg:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.6fr)] lg:gap-10">
          <div>
            <h2 className="text-sm font-semibold">What users pay</h2>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="relative inline-flex items-baseline">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-base text-muted-foreground">
                  ₹
                </span>
                <Input
                  id="coin-value"
                  aria-label="Rupees the user pays"
                  inputMode="decimal"
                  value={value}
                  disabled={!saved}
                  onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ""))}
                  aria-invalid={minor === null ? true : undefined}
                  aria-describedby="coin-value-hint"
                  className="h-11 w-24 pl-7 font-mono text-xl tabular-nums"
                />
              </span>
              <span className="font-heading text-xl font-semibold tracking-tight">buys</span>
              <Input
                id="coin-rate-coins"
                aria-label="Coins it buys"
                inputMode="numeric"
                value={rateCoins}
                disabled={!saved}
                onChange={(e) => setRateCoins(e.target.value.replace(/\D/g, ""))}
                aria-invalid={coinsPer === null ? true : undefined}
                aria-describedby="coin-value-hint"
                className="h-11 w-24 font-mono text-xl tabular-nums"
              />
              <span className="font-heading text-xl font-semibold tracking-tight">coins</span>
            </div>
            <p id="coin-value-hint" className="mt-3 max-w-xs text-sm text-muted-foreground">
              {rate
                ? `₹${(rate.amountMinor / rate.credits / 100).toLocaleString("en-IN", { maximumFractionDigits: 4 })} a coin. Packs without their own price use this rate.`
                : "Packs without their own price use this rate."}
            </p>
            {saved && margin !== null && (
              <motion.div
                key={margin < 0 ? "loss" : "margin"}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                className={cn(
                  "mt-4 max-w-xs rounded-lg border px-3 py-2.5 text-sm",
                  margin < 0 ? "border-destructive/50 bg-destructive/10" : "border-border bg-muted/40",
                )}
              >
                <p className="text-xs text-muted-foreground">For {rate!.credits.toLocaleString("en-IN")} coins</p>
                <p className="mt-1.5 flex items-baseline justify-between gap-3">
                  <span className="text-muted-foreground">Users pay</span>
                  <span className="font-mono tabular-nums">{rupees(rate!.amountMinor)}</span>
                </p>
                <p className="mt-1 flex items-baseline justify-between gap-3">
                  <span className="text-muted-foreground">Creators can cash out</span>
                  <span className="font-mono tabular-nums">{rupees(creatorsGet!)}</span>
                </p>
                <p className="mt-1 flex items-baseline justify-between gap-3">
                  <span className="text-muted-foreground">{margin < 0 ? "Platform loses" : "Platform keeps"}</span>
                  <span className={cn("font-mono tabular-nums", margin < 0 ? "text-destructive" : "text-primary")}>
                    {rupees(Math.abs(margin))}
                  </span>
                </p>
                {margin < 0 && (
                  <p className="mt-2 flex gap-1.5 text-xs text-destructive">
                    <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    Users would pay less than creators cash out.
                  </p>
                )}
                <Link href="/payouts" className="mt-2 inline-block text-xs text-primary underline-offset-4 hover:underline">
                  Change what creators get on Payouts
                </Link>
              </motion.div>
            )}
          </div>

          <div>
            <h2 className="text-sm font-semibold">Coin packs</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              What users can buy in the app. Leave a price blank to use the rate, or set one for a deal.
            </p>
            <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
              <AnimatePresence initial={false}>
                {packs.map((p, i) => {
                  const price = packPrice(p, rate);
                  const atRate = rate ? priceFor(p.credits, rate) : null;
                  const extra =
                    p.price.trim() && price !== null && rate
                      ? Math.floor((price * rate.credits) / rate.amountMinor)
                      : null;
                  const cheap = price !== null && price < MIN_PACK_MINOR;
                  return (
                    <motion.li
                      key={p.id ?? `new-${p.credits}-${i}`}
                      layout
                      initial={{ opacity: 0, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.96 }}
                      transition={{ duration: 0.18 }}
                      className={cn(
                        "group relative rounded-lg border border-border bg-muted/40 px-3 py-2.5",
                        cheap && "border-destructive/60",
                      )}
                    >
                      <p className="font-mono text-lg font-medium tabular-nums">
                        {p.credits.toLocaleString("en-IN")}
                        <span className="ml-1 font-sans text-xs font-normal text-muted-foreground">coins</span>
                      </p>
                      <span className="relative mt-1 flex items-center">
                        <span className="pointer-events-none absolute left-2 font-mono text-sm text-muted-foreground">₹</span>
                        <Input
                          aria-label={`Price of the ${p.credits}-coin pack`}
                          inputMode="decimal"
                          value={p.price}
                          placeholder={atRate === null ? "" : String(atRate / 100)}
                          disabled={!saved}
                          onChange={(e) => {
                            const v = e.target.value.replace(/[^\d.]/g, "");
                            setPacks((all) => all.map((q, j) => (j === i ? { ...q, price: v } : q)));
                          }}
                          className={cn(
                            "h-8 pl-5 font-mono text-sm tabular-nums",
                            p.price.trim() ? "text-primary" : "text-muted-foreground",
                            cheap && "text-destructive",
                          )}
                        />
                      </span>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {!p.price.trim()
                          ? "At the rate"
                          : extra !== null && p.credits > extra
                            ? `Deal · ${(p.credits - extra).toLocaleString("en-IN")} extra coins`
                            : "Custom price"}
                      </p>
                      <button
                        type="button"
                        aria-label={`Remove the ${p.credits}-coin pack`}
                        onClick={() => setPacks((all) => all.filter((_, j) => j !== i))}
                        className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-md text-muted-foreground opacity-60 outline-none hover:bg-background hover:text-foreground hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X className="size-3.5" aria-hidden />
                      </button>
                    </motion.li>
                  );
                })}
              </AnimatePresence>
              {packs.length < 12 && (
                <li className="flex items-center gap-1 rounded-lg border border-dashed border-border px-2 py-2">
                  <Input
                    aria-label="Coins in the new pack"
                    inputMode="numeric"
                    placeholder="Coins"
                    value={adding}
                    disabled={!saved}
                    onChange={(e) => setAdding(e.target.value.replace(/\D/g, ""))}
                    onKeyDown={(e) => e.key === "Enter" && addPack()}
                    className="h-8 min-w-0 border-0 bg-transparent font-mono tabular-nums shadow-none focus-visible:ring-0"
                  />
                  <Input
                    aria-label="Price of the new pack in rupees (blank = at the rate)"
                    inputMode="decimal"
                    placeholder="₹"
                    value={addingPrice}
                    disabled={!saved}
                    onChange={(e) => setAddingPrice(e.target.value.replace(/[^\d.]/g, ""))}
                    onKeyDown={(e) => e.key === "Enter" && addPack()}
                    className="h-8 min-w-0 border-0 bg-transparent font-mono tabular-nums shadow-none focus-visible:ring-0"
                  />
                  <Button size="icon-sm" variant="ghost" aria-label="Add pack" onClick={addPack} disabled={!adding}>
                    <Plus aria-hidden />
                  </Button>
                </li>
              )}
            </ul>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {dirty && (
            <motion.div
              key="savebar"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="overflow-hidden border-t border-border bg-muted/40"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <p className={cn("text-sm", error ? "text-destructive" : "text-muted-foreground")}>
                  {error ?? "Applies to new purchases. Orders already placed keep their price."}
                </p>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => saved && adopt(saved)} disabled={saving}>
                    Discard
                  </Button>
                  <Button size="sm" onClick={save} disabled={saving || Boolean(error)}>
                    {saving ? "Saving…" : "Save coin settings"}
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>
    </MotionConfig>
  );
}
