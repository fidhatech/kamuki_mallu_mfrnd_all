"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleAlert } from "lucide-react";
import { toast } from "sonner";
import { CoinSettingsCard } from "../../components/CoinSettingsCard";
import { PricingEditor, type PricingChanges } from "../../components/PricingEditor";
import { BlurFade } from "../../components/ui/blur-fade";
import { Skeleton } from "../../components/ui/skeleton";
import { api } from "../../lib/api";
import { cacheGet, cacheKey, cacheSet } from "../../lib/pageCache";
import type { PlatformPricing, Pricing } from "../../lib/types";

const PRICE_LABELS: Record<keyof Pricing, string> = {
  audioPerMinute: "Audio calls",
  videoPerMinute: "Video calls",
  chatPerMinute: "Chat",
  subscriptionWeekly: "Subscriptions",
};

const KEY = cacheKey("platform-pricing");

export default function PricingPage() {
  const [platform, setPlatform] = useState<PlatformPricing | null>(() => cacheGet<PlatformPricing>(KEY) ?? null);

  const load = useCallback(async () => {
    const res = await api.getPlatformPricing();
    if (res.ok && res.data) {
      setPlatform(res.data);
      cacheSet(KEY, res.data);
    } else {
      toast(res.error ?? "Couldn't load pricing");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const save = async (changes: PricingChanges) => {
    const body: Parameters<typeof api.updatePlatformPricing>[0] = {};
    if (Object.keys(changes.pricing).length) body.pricing = changes.pricing;
    if (Object.keys(changes.commission).length) {
      body.commission = changes.commission as Record<string, number>;
    }
    if (Object.keys(changes.billingBlockSeconds).length) {
      body.billingBlockSeconds = changes.billingBlockSeconds as Record<string, number>;
    }
    if (changes.subscriptionPeriodDays != null) body.subscriptionPeriodDays = changes.subscriptionPeriodDays;
    const res = await api.updatePlatformPricing(body);
    if (res.ok && res.data) {
      setPlatform(res.data);
      cacheSet(KEY, res.data);
      toast("Pricing saved for every creator");
      return true;
    }
    toast(res.error ?? "Couldn't save pricing");
    return false;
  };

  const unpriced = platform
    ? (Object.keys(PRICE_LABELS) as (keyof Pricing)[]).filter((k) => platform.pricing[k] === null)
    : [];

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Pricing</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          What users pay, the platform&apos;s cut, and what a coin is worth. To change one creator, open their page.
        </p>
      </header>

      {!platform ? (
        <div className="space-y-3 rounded-xl border border-border bg-card p-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : (
        <BlurFade delay={0.05} inView={false}>
          <div className="space-y-4">
            {unpriced.length > 0 && (
              <div
                role="status"
                className="flex items-start gap-3 rounded-xl border border-primary/30 bg-accent/50 px-4 py-3 text-sm"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <p>
                  <span className="font-medium">
                    {unpriced.map((k) => PRICE_LABELS[k]).join(", ")} {unpriced.length === 1 ? "has" : "have"} no price.
                  </span>{" "}
                  <span className="text-muted-foreground">
                    Creators can&apos;t offer {unpriced.length === 1 ? "it" : "them"} until you set one here or on their page.
                  </span>
                </p>
              </div>
            )}
            <PricingEditor
              mode="platform"
              platform={platform}
              values={{
                pricing: platform.pricing,
                commission: platform.commission,
                billingBlockSeconds: platform.billingBlockSeconds,
                subscriptionPeriodDays: platform.subscriptionPeriodDays ?? 7,
              }}
              onSave={save}
            />
          </div>
        </BlurFade>
      )}

      <BlurFade delay={0.12} inView={false}>
        <CoinSettingsCard />
      </BlurFade>
    </div>
  );
}
