"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { Crown } from "lucide-react";
import { CreatorAvatar } from "./CreatorAvatar";
import { BorderBeam } from "./ui/border-beam";
import { MagicCard } from "./ui/magic-card";
import { NumberTicker } from "./ui/number-ticker";
import { cn } from "@/lib/utils";

export interface PodiumEntry {
  id: string;
  name: string;
  detail: string | null;
  photoId: string | null;
  value: number;
  href?: string;
}

/**
 * The top three of a leaderboard, set apart from the table below it. First place sits in the
 * middle, raised, with the beam; on a phone they simply stack in rank order.
 */
export function Podium({ entries, unit }: { entries: PodiumEntry[]; unit: string }) {
  const top = entries.slice(0, 3);
  if (top.length === 0) return null;
  // Visual order 2-1-3 on wide screens; DOM order stays 1-2-3 for screen readers.
  const order = ["sm:order-2", "sm:order-1", "sm:order-3"];

  return (
    <ol className="grid items-end gap-3 sm:grid-cols-3" aria-label="Top three">
      {top.map((e, i) => {
        const first = i === 0;
        const body = (
          <MagicCard
            className={cn("relative rounded-xl ring-1 ring-border", first && "ring-primary/40")}
            gradientFrom="var(--ring)"
            gradientTo="var(--primary)"
            gradientColor="var(--ring)"
            gradientOpacity={0.1}
            gradientSize={220}
          >
            <div className={cn("flex flex-col items-center px-4 text-center", first ? "py-7" : "py-5")}>
              <span
                className={cn(
                  "mb-3 flex size-7 items-center justify-center rounded-full font-mono text-xs font-semibold",
                  first ? "bg-primary text-primary-foreground" : "bg-muted text-foreground",
                )}
              >
                {first ? <Crown className="size-3.5" aria-label="First" /> : i + 1}
              </span>
              <CreatorAvatar profilePhotoId={e.photoId} label={e.name} size={first ? "lg" : "default"} />
              <p className="mt-3 w-full truncate text-sm font-semibold">{e.name}</p>
              {e.detail && <p className="w-full truncate font-mono text-xs text-muted-foreground">{e.detail}</p>}
              <p className={cn("mt-3 font-heading font-semibold tracking-tight", first ? "text-3xl" : "text-2xl")}>
                <NumberTicker value={e.value} className="tracking-tight text-current" />
                <span className="ml-1 font-sans text-xs font-normal text-muted-foreground">{unit}</span>
              </p>
            </div>
            {first && <BorderBeam size={90} duration={7} colorFrom="var(--ring)" colorTo="var(--primary)" borderWidth={1.5} />}
          </MagicCard>
        );
        return (
          <motion.li
            key={e.id}
            className={order[i]}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: [0.15, 0, 0.25][i], ease: "easeOut" }}
          >
            {e.href ? (
              <Link href={e.href} className="block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                {body}
              </Link>
            ) : (
              body
            )}
          </motion.li>
        );
      })}
    </ol>
  );
}
