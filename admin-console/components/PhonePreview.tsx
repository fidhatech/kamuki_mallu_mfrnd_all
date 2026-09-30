"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { AnimatePresence, motion } from "motion/react";
import { Android } from "./ui/android";

/**
 * The top of a phone's lock screen showing what the test will look like as it's typed. The
 * Android mockup is an SVG; the screen content is HTML laid over its screen rect (x 9, y 14,
 * 360×800 inside a 378×830 frame), and only the top of the phone shows — the rest fades out.
 * `sentKey` replays the notification's arrival each time a send goes out. Shared by the
 * Notifications page (test push) and Bonus coins (what a grant's recipients will see).
 */
export function PhonePreview({
  title,
  body,
  sentKey,
  fallbackTitle = "Test notification",
  fallbackBody = "Push notifications are working on this device.",
}: {
  title: string;
  body: string;
  sentKey: number;
  fallbackTitle?: string;
  fallbackBody?: string;
}) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  return (
    <div
      className="relative mx-auto h-64 w-full max-w-[17rem] overflow-hidden mask-[linear-gradient(to_bottom,black_70%,transparent)]"
      aria-hidden
    >
      <div className="relative aspect-[378/830] w-full">
        <Android width={378} height={830} className="absolute inset-0 size-full" />
        <div className="absolute top-[1.7%] left-[2.4%] h-[96.4%] w-[95.2%] overflow-hidden rounded-[2.2rem] bg-[radial-gradient(120%_60%_at_50%_0%,oklch(0.58_0.215_13),oklch(0.3_0.1_8)_60%,oklch(0.17_0.03_345))] px-3 pt-9 text-white">
          <p className="text-center font-heading text-5xl leading-none font-semibold tracking-tight">
            {now.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false })}
          </p>
          <p className="mt-1.5 text-center text-[0.7rem] text-white/75">
            {now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}
          </p>
          <AnimatePresence mode="popLayout">
            <motion.div
              key={sentKey}
              initial={{ opacity: 0, y: -18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 380, damping: 28 }}
              className="mt-5 rounded-2xl bg-white/90 p-2.5 text-[#141216] shadow-lg backdrop-blur"
            >
              <div className="flex items-center gap-1.5 text-[0.6rem] text-[#141216]/60">
                <Image src="/icon.svg" alt="" width={14} height={14} className="size-3.5 rounded-[4px]" />
                <span className="flex-1">Mallu Frnd</span>
                <span>now</span>
              </div>
              <p className="mt-1 truncate text-[0.75rem] font-semibold">{title || fallbackTitle}</p>
              <p className="line-clamp-2 text-[0.7rem] leading-snug text-[#141216]/75">
                {body || fallbackBody}
              </p>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

