"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { BellRing, Filter, RotateCw, Search, Send, Smartphone, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Android } from "../../components/ui/android";
import { Badge } from "../../components/ui/badge";
import { BorderBeam } from "../../components/ui/border-beam";
import { Button } from "../../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { NumberTicker } from "../../components/ui/number-ticker";
import { Skeleton } from "../../components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../../components/ui/table";
import { Textarea } from "../../components/ui/textarea";
import { api } from "../../lib/api";
import { cacheGet, cacheKey, cacheSet } from "../../lib/pageCache";
import { relativeTime } from "../../lib/format";
import { cn } from "../../lib/utils";
import type {
  Cursor,
  PushDevice,
  PushLogEntry,
  PushOutcome,
  PushStatus,
  PushTestResult,
  PushType,
} from "../../lib/types";

/** What each push is, in the words an operator would use — never the wire name. */
const TYPE_LABELS: Record<PushType, string> = {
  call: "Incoming call",
  call_ended: "Call ring cleared",
  chat_message: "Chat message",
  new_subscriber: "New subscriber",
  subscription_expiring: "Subscription ending",
  withdrawal_update: "Withdrawal update",
  new_content: "New post",
  test: "Test",
};

const OUTCOME_LABELS: Record<PushOutcome, string> = {
  sent: "Sent",
  no_devices: "No devices",
  unconfigured: "Push off",
  error: "Failed",
};

const OUTCOME_BADGE: Record<PushOutcome, "outline" | "success" | "destructive" | "secondary"> = {
  sent: "success",
  no_devices: "secondary",
  unconfigured: "secondary",
  error: "destructive",
};

const TYPE_OPTIONS = [
  { value: "all", label: "All notifications" },
  ...(Object.keys(TYPE_LABELS) as PushType[]).map((t) => ({ value: t, label: TYPE_LABELS[t] })),
];

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

/* ───────────── Status ───────────── */

function StatusPill({ status }: { status: PushStatus }) {
  return (
    <span
      className="inline-flex items-center gap-2 rounded-full border border-border bg-card py-1 pr-3 pl-2.5 text-sm"
      title={status.projectId ? `Firebase project ${status.projectId}` : undefined}
    >
      <span className="relative flex size-2">
        {status.configured && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-50 motion-reduce:hidden" />
        )}
        <span className={cn("relative inline-flex size-2 rounded-full", status.configured ? "bg-success" : "bg-muted-foreground")} />
      </span>
      {status.configured ? "Push is on" : "Push is off"}
    </span>
  );
}

function PushOff() {
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h2 className="text-sm font-semibold">Push is off</h2>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">
        Calls and chat still work when both people have the app open. A creator whose app is in the
        background won&apos;t ring for a call or hear about a message, and nobody gets subscription,
        withdrawal or new-post notifications.
      </p>
      <p className="mt-3 text-sm text-muted-foreground">
        To turn it on, set these in the backend environment and restart:
      </p>
      <ul className="mt-1.5 space-y-0.5 font-mono text-xs">
        <li>FIREBASE_PROJECT_ID</li>
        <li>FIREBASE_CLIENT_EMAIL</li>
        <li>FIREBASE_PRIVATE_KEY</li>
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">
        All three come from the service-account key in Firebase Console, under Project settings,
        then Service accounts.
      </p>
    </section>
  );
}

function Reach({ status }: { status: PushStatus }) {
  const { total, usersWithDevices, byPlatform } = status.devices;
  const platforms = Object.entries(byPlatform).sort((a, b) => b[1] - a[1]);
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h2 className="text-sm font-semibold">Who can be reached</h2>
      <p className="mt-3 font-heading text-4xl font-semibold tracking-tight">
        {usersWithDevices ? <NumberTicker value={usersWithDevices} className="tracking-tight text-current" /> : 0}
        <span className="ml-2 font-sans text-base font-normal text-muted-foreground">
          {usersWithDevices === 1 ? "person" : "people"}
        </span>
      </p>
      <p className="mt-1 text-sm text-muted-foreground">on {plural(total, "registered device")}</p>

      {total > 0 && (
        <>
          <div className="mt-4 flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            {platforms.map(([p, n], i) => (
              <motion.div
                key={p}
                className={cn("h-full", i === 0 ? "bg-chart-1" : "bg-chart-2")}
                initial={{ width: 0 }}
                animate={{ width: `${(n / total) * 100}%` }}
                transition={{ duration: 0.6, delay: 0.1 + i * 0.08, ease: "easeOut" }}
              />
            ))}
          </div>
          <dl className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-xs">
            {platforms.map(([p, n], i) => (
              <div key={p} className="flex items-center gap-2">
                <span className={cn("size-2 rounded-full", i === 0 ? "bg-chart-1" : "bg-chart-2")} aria-hidden />
                <dt className="text-muted-foreground">{p === "ios" ? "iOS" : "Android"}</dt>
                <dd className="font-mono tabular-nums">{n.toLocaleString("en-IN")}</dd>
              </div>
            ))}
          </dl>
        </>
      )}

      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
        A device registers when someone signs in to the app. Signing out removes it, and devices
        Firebase reports as uninstalled are removed on the next send.
      </p>
    </section>
  );
}

/** Headline delivery rate, then one row per notification kind; the rose bar is its share of sends. */
function Delivery({ status }: { status: PushStatus }) {
  const rows = status.last7Days.byType;
  const sent = status.last7Days.byOutcome.sent;
  const failedSends = status.last7Days.byOutcome.error?.sends ?? 0;
  const max = Math.max(1, ...rows.map((r) => r.sends));
  const tried = sent ? sent.delivered + sent.failed : 0;
  const rate = tried ? Math.round((sent!.delivered / tried) * 100) : null;

  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h2 className="text-sm font-semibold">Last 7 days</h2>
      {rate === null ? (
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          No notifications went out this week. They start once someone with the app registered gets a
          call, a message or a subscriber.
        </p>
      ) : (
        <>
          <p className="mt-3 font-heading text-4xl font-semibold tracking-tight">
            <NumberTicker value={rate} className="tracking-tight text-current" />%
            <span className="ml-2 font-sans text-base font-normal text-muted-foreground">delivered</span>
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {plural(sent!.delivered, "delivery", "deliveries")}
            {sent!.pruned > 0 && `, ${plural(sent!.pruned, "dead device")} removed`}
            {failedSends > 0 && `, ${plural(failedSends, "failed send")}`}
          </p>
        </>
      )}
      {rows.length > 0 && (
        <table className="mt-4 w-full text-sm">
          <caption className="sr-only">Notifications sent per kind in the last 7 days</caption>
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="pb-2 font-normal">Kind</th>
              <th className="pb-2 text-right font-normal">Sends</th>
              <th className="pb-2 pl-4 text-right font-normal">Delivered</th>
              <th className="w-1/3 pb-2 pl-4 font-normal">
                <span className="sr-only">Volume</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.type} className="border-t border-border">
                <td className="py-2">{TYPE_LABELS[r.type] ?? r.type}</td>
                <td className="py-2 text-right font-mono tabular-nums">{r.sends.toLocaleString("en-IN")}</td>
                <td className="py-2 pl-4 text-right font-mono tabular-nums">{r.delivered.toLocaleString("en-IN")}</td>
                <td className="py-2 pl-4">
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <motion.div
                      className="h-full rounded-full bg-chart-1"
                      initial={{ width: 0 }}
                      animate={{ width: `${(r.sends / max) * 100}%` }}
                      transition={{ duration: 0.6, delay: 0.1 + i * 0.05, ease: "easeOut" }}
                    />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/* ───────────── Phone preview ───────────── */

/**
 * The top of a phone's lock screen showing what the test will look like as it's typed. The
 * Android mockup is an SVG; the screen content is HTML laid over its screen rect (x 9, y 14,
 * 360×800 inside a 378×830 frame), and only the top of the phone shows — the rest fades out.
 * `sentKey` replays the notification's arrival each time a send goes out.
 */
function PhonePreview({ title, body, sentKey }: { title: string; body: string; sentKey: number }) {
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
              <p className="mt-1 truncate text-[0.75rem] font-semibold">{title || "Test notification"}</p>
              <p className="line-clamp-2 text-[0.7rem] leading-snug text-[#141216]/75">
                {body || "Push notifications are working on this device."}
              </p>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

/* ───────────── Person lookup + test send ───────────── */

interface Person {
  id: string;
  name: string;
  phone: string | null;
  role: "user" | "creator";
}

function usePersonSearch(q: string) {
  const [results, setResults] = useState<Person[]>([]);
  // The term the current results answer — "no matches" is only true once it equals the input.
  const [answered, setAnswered] = useState("");
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      const [users, creators] = await Promise.all([
        api.adminUsers({ q: term, limit: 5 }),
        api.adminCreators({ q: term, limit: 5 }),
      ]);
      setResults([
        ...(creators.data?.creators ?? []).map((c) => ({
          id: c.userId,
          name: c.displayName || c.name || "Unnamed creator",
          phone: c.phone,
          role: "creator" as const,
        })),
        ...(users.data?.users ?? []).map((u) => ({ id: u.id, name: u.name, phone: u.phone, role: "user" as const })),
      ]);
      setAnswered(term);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return { results, searched: answered === q.trim() };
}

const RESULT_COPY: Record<PushOutcome, (r: PushTestResult) => string> = {
  sent: (r) =>
    `Firebase accepted it for ${plural(r.successCount ?? 0, "device")}` +
    ((r.failureCount ?? 0) > 0 ? `, ${r.failureCount} failed` : "") +
    ((r.prunedCount ?? 0) > 0 ? `, ${r.prunedCount} uninstalled device removed` : "") +
    ". Check the phone.",
  no_devices: () => "This person has no registered device. Ask them to open the app while signed in.",
  unconfigured: () => "Push is off, so nothing was sent. Set the Firebase credentials first.",
  error: () => "Firebase rejected the send.",
};

function TestSend({ configured, onSent }: { configured: boolean; onSent: () => void }) {
  const [q, setQ] = useState("");
  const { results, searched } = usePersonSearch(q);
  const [person, setPerson] = useState<Person | null>(null);
  const [devices, setDevices] = useState<PushDevice[] | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<PushTestResult | null>(null);
  const [sentKey, setSentKey] = useState(0);

  const loadDevices = useCallback(async (id: string) => {
    const res = await api.userDevices(id);
    if (res.ok && res.data) setDevices(res.data.devices);
    else toast.error(res.error ?? "Couldn't load devices");
  }, []);

  const choose = (p: Person) => {
    setPerson(p);
    setQ("");
    setResult(null);
    setDevices(null);
    loadDevices(p.id);
  };

  const remove = async (d: PushDevice) => {
    const res = await api.removeDevice(d.id);
    if (!res.ok) return toast.error(res.error ?? "Couldn't remove device");
    toast.success("Device removed");
    if (person) loadDevices(person.id);
  };

  const send = async () => {
    if (!person) return;
    setSending(true);
    setResult(null);
    const res = await api.sendTestPush({
      userId: person.id,
      title: title || undefined,
      body: body || undefined,
    });
    setSending(false);
    if (!res.ok || !res.data) {
      toast.error(res.error ?? "Test notification failed");
      return;
    }
    setResult(res.data);
    if (res.data.outcome === "sent") setSentKey((k) => k + 1);
    loadDevices(person.id);
    onSent();
  };

  return (
    <section className="relative overflow-hidden rounded-xl border border-border bg-card p-4">
      {sending && <BorderBeam duration={2.5} size={80} colorFrom="var(--chart-1)" colorTo="var(--ring)" />}
      <h2 className="text-sm font-semibold">Send a test notification</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Goes to every device the person is signed in on. Use it to check a phone before a creator
        goes live.
      </p>

      <div className="mt-4 rounded-lg bg-muted/60 pt-4">
        <PhonePreview title={title} body={body} sentKey={sentKey} />
      </div>

      {!person ? (
        <div className="relative mt-4">
          <Label htmlFor="push-person" className="sr-only">
            Find a person
          </Label>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="push-person"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Find a person by name or phone"
              className="pl-9"
              autoComplete="off"
            />
          </div>
          {results.length > 0 && (
            // In the flow, not a floating dropdown: this card clips its overflow (for the border
            // beam), which cut an absolutely positioned list off below the search field.
            <ul className="mt-2 divide-y divide-border overflow-hidden rounded-lg border border-border bg-popover animate-in fade-in slide-in-from-top-1 duration-150">
              {results.map((p) => (
                <li key={`${p.role}-${p.id}`}>
                  <button
                    type="button"
                    onClick={() => choose(p)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                  >
                    <span className="truncate">{p.name}</span>
                    <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-mono">{p.phone ?? ""}</span>
                      <Badge variant="outline">{p.role === "creator" ? "Creator" : "User"}</Badge>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {q.trim().length >= 2 && searched && results.length === 0 && (
            <p className="mt-2 text-xs text-muted-foreground">No one matches that yet.</p>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{person.name}</p>
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-mono">{person.phone}</span>
                <Badge variant="outline">{person.role === "creator" ? "Creator" : "User"}</Badge>
              </p>
            </div>
            <Button size="icon-sm" variant="ghost" aria-label="Choose someone else" onClick={() => setPerson(null)}>
              <X />
            </Button>
          </div>

          <div>
            <p className="text-xs text-muted-foreground">
              {devices === null
                ? "Loading devices…"
                : devices.length === 0
                  ? "No registered devices. They need to open the app while signed in."
                  : plural(devices.length, "registered device")}
            </p>
            {devices && devices.length > 0 && (
              <ul className="mt-2 divide-y divide-border rounded-md border border-border">
                {devices.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <Smartphone className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block">{d.platform === "ios" ? "iOS" : "Android"}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground" title={d.tokenPreview}>
                        {d.tokenPreview}
                      </span>
                    </span>
                    <span
                      className="shrink-0 text-xs text-muted-foreground"
                      title={new Date(d.lastSeenAt).toLocaleString()}
                    >
                      seen {relativeTime(d.lastSeenAt)}
                    </span>
                    <Button
                      size="icon-sm"
                      variant="destructive"
                      aria-label="Remove this device"
                      onClick={() => remove(d)}
                    >
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="push-title">Title</Label>
            <Input
              id="push-title"
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Test notification"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="push-body">Message</Label>
            <Textarea
              id="push-body"
              value={body}
              maxLength={240}
              rows={2}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Push notifications are working on this device."
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button className="flex-1" onClick={send} disabled={sending || !configured || devices?.length === 0}>
              <Send />
              {sending ? "Sending…" : "Send test"}
            </Button>
            {!configured && <span className="text-xs text-muted-foreground">Turn push on to send.</span>}
          </div>

          {result && (
            <p
              role="status"
              className="text-sm animate-in fade-in slide-in-from-bottom-1 duration-300"
            >
              {RESULT_COPY[result.outcome](result)}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/* ───────────── Send log ───────────── */

type LogPage = { entries: PushLogEntry[]; nextCursor: Cursor };
const logKey = (type: string) => cacheKey("push", "log", type);
const STATUS_KEY = cacheKey("push", "status");

function SendLog({ refreshKey }: { refreshKey: number }) {
  const [initial] = useState(() => cacheGet<LogPage>(logKey("all")));
  const [rows, setRows] = useState<PushLogEntry[]>(initial?.entries ?? []);
  const [nextCursor, setNextCursor] = useState<Cursor>(initial?.nextCursor ?? null);
  const [type, setType] = useState("all");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    // Show what this filter returned last time, if anything, while it re-fetches.
    const hit = cacheGet<LogPage>(logKey(type));
    if (hit) {
      setRows(hit.entries);
      setNextCursor(hit.nextCursor);
    }
    const res = await api.pushLog({ type: type === "all" ? undefined : (type as PushType), limit: 50 });
    if (res.ok && res.data) {
      setRows(res.data.entries);
      setNextCursor(res.data.nextCursor);
      cacheSet(logKey(type), res.data);
    } else {
      toast.error(res.error ?? "Couldn't load the send log");
    }
    setLoading(false);
  }, [type]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load, refreshKey]);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    const res = await api.pushLog({
      type: type === "all" ? undefined : (type as PushType),
      limit: 50,
      cursor: nextCursor,
    });
    setLoadingMore(false);
    if (res.ok && res.data) {
      setRows((r) => [...r, ...res.data!.entries]);
      setNextCursor(res.data.nextCursor);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold">Send log</h2>
        <Select value={type} onValueChange={(v) => setType(v ?? "all")}>
          <SelectTrigger size="sm" className="w-52">
            <Filter className="text-muted-foreground" />
            <SelectValue>{(v: string) => TYPE_OPTIONS.find((o) => o.value === v)?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {TYPE_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">Notification</TableHead>
              <TableHead>To</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="pr-4 text-right">Delivered</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && rows.length === 0 &&
              Array.from({ length: 5 }, (_, i) => (
                <TableRow key={i} className="hover:bg-transparent">
                  <TableCell className="pl-4">
                    <Skeleton className="h-4 w-28" />
                    <Skeleton className="mt-1.5 h-3 w-14" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-4 w-32" />
                  </TableCell>
                  <TableCell>
                    <Skeleton className="h-5 w-16 rounded-full" />
                  </TableCell>
                  <TableCell className="pr-4">
                    <Skeleton className="ml-auto h-4 w-12" />
                  </TableCell>
                </TableRow>
              ))}
            {!loading && rows.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={4} className="p-0">
                  <Empty className="py-14">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <BellRing />
                      </EmptyMedia>
                      <EmptyTitle>Nothing sent yet</EmptyTitle>
                      <EmptyDescription>
                        Every notification shows up here for 30 days. Send a test to see one.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </TableCell>
              </TableRow>
            )}
            {!(loading && rows.length === 0) &&
              rows.map((r) => (
                <TableRow key={r.id} className="animate-in fade-in duration-300">
                  <TableCell className="py-3 pl-4">
                    <p className="text-sm whitespace-nowrap">{TYPE_LABELS[r.type] ?? r.type}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground" title={new Date(r.createdAt).toLocaleString()}>
                      {relativeTime(r.createdAt)}
                    </p>
                  </TableCell>
                  <TableCell className="text-sm">
                    {r.user ? (
                      <>
                        <p className="whitespace-nowrap">{r.user.name}</p>
                        <p className="mt-0.5 font-mono text-xs text-muted-foreground">{r.user.phone}</p>
                      </>
                    ) : (
                      <span className="text-muted-foreground">{plural(r.recipientCount, "subscriber")}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={OUTCOME_BADGE[r.outcome]} title={r.error ?? undefined}>
                      {OUTCOME_LABELS[r.outcome]}
                    </Badge>
                    {r.prunedCount > 0 && (
                      <p className="mt-1 text-xs text-muted-foreground">{plural(r.prunedCount, "dead device")} removed</p>
                    )}
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <span className="font-mono text-sm tabular-nums">{r.successCount}</span>
                    <span className="text-xs text-muted-foreground"> of {plural(r.tokenCount, "device")}</span>
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </div>

      {nextCursor && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? "Loading…" : "Show older"}
          </Button>
        </div>
      )}
    </section>
  );
}

/* ───────────── Page ───────────── */

export default function NotificationsPage() {
  const [status, setStatus] = useState<PushStatus | null>(() => cacheGet<PushStatus>(STATUS_KEY) ?? null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const loadStatus = useCallback(async () => {
    const res = await api.pushStatus();
    if (res.ok && res.data) {
      setStatus(res.data);
      cacheSet(STATUS_KEY, res.data);
    }
    else toast.error(res.error ?? "Couldn't load notification status");
    setRefreshing(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadStatus();
  }, [loadStatus, refreshKey]);

  // Keeps the current status on screen while it reloads, so the test composer (and whoever is
  // picked in it) survives a refresh.
  const refresh = () => {
    setRefreshing(true);
    setRefreshKey((k) => k + 1);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">Notifications</h1>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              The push notifications that ring a creator&apos;s phone for a call and tell people about
              messages, subscribers, withdrawals and new posts.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {status && <StatusPill status={status} />}
            <Button size="sm" variant="outline" onClick={refresh} disabled={!status || refreshing}>
              <RotateCw className={cn((!status || refreshing) && "animate-spin")} />
              Refresh
            </Button>
          </div>
        </header>

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_23rem]">
          <div className="min-w-0 space-y-6">
            {!status ? (
              <div className="grid gap-4 md:grid-cols-2">
                <Skeleton className="h-52 rounded-xl" />
                <Skeleton className="h-52 rounded-xl" />
              </div>
            ) : (
              <>
                {!status.configured && <PushOff />}
                <div className="grid items-start gap-4 md:grid-cols-2">
                  <Reach status={status} />
                  <Delivery status={status} />
                </div>
              </>
            )}
            <SendLog refreshKey={refreshKey} />
          </div>

          <aside className="xl:sticky xl:top-0">
            {status ? (
              <TestSend configured={status.configured} onSent={() => setRefreshKey((k) => k + 1)} />
            ) : (
              <Skeleton className="h-[34rem] rounded-xl" />
            )}
          </aside>
        </div>
      </div>
    </MotionConfig>
  );
}
