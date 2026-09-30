"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import confetti from "canvas-confetti";
import { CircleMinus, Gift, Play, RotateCw, TriangleAlert, UserRound, X } from "lucide-react";
import { toast } from "sonner";
import { PhonePreview } from "../../components/PhonePreview";
import { SearchInput } from "../../components/SearchInput";
import { Segmented } from "../../components/Segmented";
import { Badge } from "../../components/ui/badge";
import { BorderBeam } from "../../components/ui/border-beam";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { NumberTicker } from "../../components/ui/number-ticker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { Skeleton } from "../../components/ui/skeleton";
import { api } from "../../lib/api";
import { formatMinor, relativeTime } from "../../lib/format";
import { usePersonSearch, type Person } from "../../lib/usePersonSearch";
import { cn } from "../../lib/utils";
import type { BonusSettings, CoinGrant, GrantRole, GrantTarget, SegmentKind } from "../../lib/types";

// Free coins, three ways: a welcome bonus every new account gets automatically, a grant to
// chosen people / everyone in a role / a segment, and a removal from one account with a reason.
// The composer's phone shows, as it's typed, exactly the notification recipients will get.

const count = (n: number) => n.toLocaleString("en-IN");
const wholeCoins = (s: string) => (/^\d+$/.test(s) && Number(s) >= 1 ? Number(s) : null);

const ROLE_LABEL: Record<GrantRole, string> = { user: "Users", service_provider: "Creators" };

const SEGMENTS: { value: SegmentKind; label: string; days: boolean }[] = [
  { value: "joined_within", label: "Joined in the last", days: true },
  { value: "no_spend_within", label: "Haven't spent in the last", days: true },
  { value: "never_topped_up", label: "Never bought coins", days: false },
];

/* ───────────── Welcome bonus ───────────── */

function WelcomeBonus({ withdrawalMinor }: { withdrawalMinor: number | null }) {
  const [saved, setSaved] = useState<BonusSettings | null>(null);
  const [user, setUser] = useState("");
  const [creator, setCreator] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  const adopt = (s: BonusSettings) => {
    setSaved(s);
    setUser(String(s.signupBonus.user));
    setCreator(String(s.signupBonus.service_provider));
    setMessage(s.signupMessage);
  };
  useEffect(() => {
    api.getBonusSettings().then((r) => (r.ok && r.data ? adopt(r.data) : toast(r.error ?? "Couldn't load the welcome bonus")));
  }, []);

  const u = /^\d+$/.test(user) ? Number(user) : null;
  const c = /^\d+$/.test(creator) ? Number(creator) : null;
  const dirty =
    saved !== null &&
    (u !== saved.signupBonus.user || c !== saved.signupBonus.service_provider || message.trim() !== saved.signupMessage);
  const valid = u !== null && c !== null;

  const save = async () => {
    if (!valid) return;
    setSaving(true);
    const r = await api.updateBonusSettings({ signupBonus: { user: u, service_provider: c }, signupMessage: message });
    setSaving(false);
    if (r.ok && r.data) {
      adopt(r.data);
      toast("Welcome bonus saved");
    } else toast(r.error ?? "Couldn't save the welcome bonus");
  };

  if (!saved) return <Skeleton className="h-40 rounded-xl" />;
  const off = u === 0 && c === 0;

  return (
    <section className="relative overflow-hidden rounded-xl border border-border bg-card p-5">
      {dirty && valid && <BorderBeam size={100} duration={7} className="opacity-80" />}
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Welcome bonus</h2>
        <Badge variant={off ? "outline" : "success"}>{off ? "Off" : "On for new accounts"}</Badge>
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">Free coins every account gets the moment it signs up. 0 turns it off.</p>

      <div className="mt-4 grid gap-4 sm:grid-cols-[repeat(2,minmax(0,11rem))_minmax(0,1fr)]">
        {(
          [
            ["welcome-user", "New users", user, setUser],
            ["welcome-creator", "New creators", creator, setCreator],
          ] as const
        ).map(([id, label, value, set]) => (
          <div key={id}>
            <Label htmlFor={id} className="text-xs text-muted-foreground">
              {label}
            </Label>
            <div className="relative mt-1.5">
              <Input
                id={id}
                inputMode="numeric"
                value={value}
                onChange={(e) => set(e.target.value.replace(/\D/g, ""))}
                className="pr-14 font-mono tabular-nums"
              />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">coins</span>
            </div>
          </div>
        ))}
        <div>
          <Label htmlFor="welcome-message" className="text-xs text-muted-foreground">
            Message they see
          </Label>
          <Input id="welcome-message" maxLength={200} value={message} onChange={(e) => setMessage(e.target.value)} className="mt-1.5" />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {c ? (
            <span className="inline-flex items-center gap-1.5 text-foreground">
              <TriangleAlert className="size-3.5 text-primary" aria-hidden />
              Creators can withdraw these as money
              {withdrawalMinor ? `: ${formatMinor(Math.round(c * withdrawalMinor), "INR")} per new creator.` : "."}
            </span>
          ) : (
            "Existing accounts are never back-filled."
          )}
        </p>
        <Button size="sm" onClick={save} disabled={!dirty || !valid || saving}>
          {saving ? "Saving…" : "Save welcome bonus"}
        </Button>
      </div>
    </section>
  );
}

/* ───────────── Composer ───────────── */

type Mode = "people" | "all" | "segment";

function RoleToggles({ roles, onChange }: { roles: GrantRole[]; onChange: (r: GrantRole[]) => void }) {
  return (
    <div className="flex gap-2" role="group" aria-label="Who">
      {(Object.keys(ROLE_LABEL) as GrantRole[]).map((r) => {
        const on = roles.includes(r);
        return (
          <button
            key={r}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? roles.filter((x) => x !== r) : [...roles, r])}
            className={cn(
              "rounded-full border px-3 py-1.5 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              on ? "border-primary/60 bg-accent text-foreground" : "border-border text-muted-foreground hover:text-foreground",
            )}
          >
            {ROLE_LABEL[r]}
          </button>
        );
      })}
    </div>
  );
}

function PeoplePicker({ people, onChange }: { people: Person[]; onChange: (p: Person[]) => void }) {
  const [q, setQ] = useState("");
  const { results, searched } = usePersonSearch(q);
  const fresh = results.filter((r) => !people.some((p) => p.id === r.id));
  return (
    <div>
      <SearchInput id="grant-search" value={q} onChange={setQ} placeholder="Find someone by name or phone" />
      {q.trim().length >= 2 && (
        <ul className="mt-1.5 max-h-56 overflow-y-auto rounded-lg border border-border bg-popover p-1">
          {fresh.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => {
                  onChange([...people, p]);
                  setQ("");
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted"
              >
                <UserRound className="size-3.5 text-muted-foreground" aria-hidden />
                <span className="flex-1 truncate">{p.name}</span>
                <span className="font-mono text-xs text-muted-foreground">{p.phone}</span>
                <Badge variant="outline">{p.role === "creator" ? "Creator" : "User"}</Badge>
              </button>
            </li>
          ))}
          {searched && !fresh.length && <li className="px-2 py-1.5 text-sm text-muted-foreground">No one matches.</li>}
        </ul>
      )}
      {people.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          <AnimatePresence initial={false}>
            {people.map((p) => (
              <motion.li
                key={p.id}
                layout
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                className="flex items-center gap-1 rounded-full bg-muted py-1 pr-1 pl-3 text-sm"
              >
                {p.name}
                {p.role === "creator" && <span className="text-xs text-muted-foreground">(creator)</span>}
                <button
                  type="button"
                  aria-label={`Remove ${p.name}`}
                  onClick={() => onChange(people.filter((x) => x.id !== p.id))}
                  className="grid size-5 place-items-center rounded-full text-muted-foreground outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-3" aria-hidden />
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </div>
  );
}

function Composer({ withdrawalMinor, onSent }: { withdrawalMinor: number | null; onSent: () => void }) {
  const [mode, setMode] = useState<Mode>("people");
  const [people, setPeople] = useState<Person[]>([]);
  const [roles, setRoles] = useState<GrantRole[]>(["user"]);
  const [segment, setSegment] = useState<SegmentKind>("joined_within");
  const [days, setDays] = useState("7");
  const [removing, setRemoving] = useState(false);
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [reach, setReach] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [sentKey, setSentKey] = useState(0);

  const coins = wholeCoins(amount);
  const segmentNeedsDays = SEGMENTS.find((s) => s.value === segment)!.days;
  const dayCount = wholeCoins(days);
  // Removing is a correction to one account, never a bulk action.
  const canRemove = mode === "people" && people.length === 1;
  const deducting = removing && canRemove;

  const target = useMemo<GrantTarget | null>(() => {
    if (mode === "people") return people.length ? { mode: "users", userIds: people.map((p) => p.id) } : null;
    if (!roles.length) return null;
    if (mode === "all") return { mode: "all", roles };
    if (segmentNeedsDays && !dayCount) return null;
    return { mode: "segment", roles, segment: { kind: segment, ...(segmentNeedsDays ? { days: dayCount! } : {}) } };
  }, [mode, people, roles, segment, segmentNeedsDays, dayCount]);

  // Reach is recomputed on the server as the target changes, so the number is the real one.
  useEffect(() => {
    if (!target) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setReach(null);
      return;
    }
    const t = setTimeout(async () => {
      const r = await api.previewGrant(target);
      setReach(r.ok && r.data ? r.data.recipients : null);
    }, 300);
    return () => clearTimeout(t);
  }, [target]);

  const includesCreators =
    mode === "people" ? people.some((p) => p.role === "creator") : roles.includes("service_provider");
  const total = coins && reach ? coins * reach : 0;
  const error = !target
    ? mode === "people"
      ? "Pick at least one person"
      : !roles.length
        ? "Choose users, creators, or both"
        : "Enter a number of days"
    : !coins
      ? "Enter how many coins"
      : reach === 0
        ? "No one matches that yet"
        : deducting && !message.trim()
          ? "Removing coins needs a reason"
          : null;

  const reset = () => {
    setPeople([]);
    setAmount("");
    setMessage("");
    setRemoving(false);
  };

  const send = async () => {
    if (error || !target || !coins) return;
    setSending(true);
    const r = deducting
      ? await api.deductCoins({ userId: people[0].id, amount: coins, reason: message.trim() })
      : await api.createGrant({ target, amount: coins, message: message.trim() || undefined });
    setSending(false);
    setConfirming(false);
    if (!r.ok || !r.data) {
      toast(r.error ?? "Couldn't send the coins");
      return;
    }
    setSentKey((k) => k + 1);
    if (deducting) {
      toast(`Removed ${count(coins)} coins from ${people[0].name}`);
    } else {
      // The one celebratory moment on the page — and only when coins actually went out.
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        void confetti({ particleCount: 90, spread: 70, origin: { y: 0.7 }, colors: ["#F2275F", "#D4164F", "#FBE0E5", "#F5C542"] });
      }
      toast(
        r.data.status === "done"
          ? `Sent ${count(coins)} coins to ${count(r.data.processed)} ${r.data.processed === 1 ? "account" : "accounts"}`
          : `Sending ${count(coins)} coins to ${count(r.data.recipients)} accounts — follow it in the history below`,
      );
    }
    reset();
    onSent();
  };

  const bulk = mode !== "people" || people.length > 1;
  const cta = deducting
    ? `Remove ${coins ? count(coins) : ""} coins`.replace("  ", " ")
    : `Send ${coins ? `${count(coins)} coins` : "coins"}${reach ? ` to ${count(reach)} ${reach === 1 ? "account" : "accounts"}` : ""}`;

  return (
    <MotionConfig reducedMotion="user">
      <section className="relative overflow-hidden rounded-xl border border-border bg-card">
        <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(16rem,0.9fr)] lg:gap-10">
          <div className="space-y-5">
            <div>
              <h2 id="grant-who" className="text-sm font-semibold">
                Send coins
              </h2>
              <Segmented
                labelledBy="grant-who"
                className="mt-3"
                value={mode}
                onChange={(m) => {
                  setMode(m);
                  setRemoving(false);
                }}
                options={[
                  { value: "people", label: "Chosen people" },
                  { value: "all", label: "Everyone" },
                  { value: "segment", label: "A group" },
                ]}
              />
            </div>

            {mode === "people" ? (
              <PeoplePicker people={people} onChange={setPeople} />
            ) : (
              <div className="space-y-3">
                <RoleToggles roles={roles} onChange={setRoles} />
                {mode === "segment" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Select value={segment} onValueChange={(v) => setSegment(v as SegmentKind)}>
                      <SelectTrigger aria-label="Group" className="w-auto min-w-52">
                        <SelectValue>{(v: SegmentKind) => SEGMENTS.find((s) => s.value === v)?.label}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {SEGMENTS.map((s) => (
                          <SelectItem key={s.value} value={s.value}>
                            {s.label}
                            {s.days ? " … days" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {segmentNeedsDays && (
                      <div className="relative w-28">
                        <Input
                          aria-label="Days"
                          inputMode="numeric"
                          value={days}
                          onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))}
                          className="pr-11 font-mono tabular-nums"
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">days</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <AnimatePresence initial={false}>
              {canRemove && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}>
                  <Segmented
                    value={removing ? "remove" : "give"}
                    onChange={(v) => setRemoving(v === "remove")}
                    options={[
                      { value: "give", label: "Give coins" },
                      { value: "remove", label: "Remove coins" },
                    ]}
                  />
                </motion.div>
              )}
            </AnimatePresence>

            <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <div>
                <Label htmlFor="grant-amount" className="text-xs text-muted-foreground">
                  {deducting ? "Coins to remove" : "Coins each"}
                </Label>
                <div className="relative mt-1.5">
                  <Input
                    id="grant-amount"
                    inputMode="numeric"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))}
                    className="h-11 pr-14 font-mono text-lg tabular-nums"
                  />
                  <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">coins</span>
                </div>
              </div>
              <div>
                <Label htmlFor="grant-message" className="text-xs text-muted-foreground">
                  {deducting ? "Reason they see" : "Message they see (optional)"}
                </Label>
                <Input
                  id="grant-message"
                  maxLength={200}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder={deducting ? "Refunded a disputed order" : "A little something for Diwali"}
                  className="mt-1.5 h-11"
                />
              </div>
            </div>
          </div>

          <aside className="flex flex-col items-center gap-4">
            <PhonePreview
              sentKey={sentKey}
              title={coins ? (deducting ? `${count(coins)} coins removed` : `You got ${count(coins)} free coins`) : ""}
              body={message.trim()}
              fallbackTitle={deducting ? "Coins removed" : "You got free coins"}
              fallbackBody={deducting ? "An admin adjusted your wallet." : "They're in your wallet — enjoy."}
            />
            <dl className="grid w-full max-w-[17rem] grid-cols-2 gap-3 text-center">
              <div className="rounded-lg bg-muted/50 px-3 py-2.5">
                <dt className="text-xs text-muted-foreground">Reaches</dt>
                <dd className="font-heading text-2xl font-semibold tabular-nums">
                  {reach === null ? "–" : <NumberTicker value={reach} className="text-current" />}
                </dd>
              </div>
              <div className="rounded-lg bg-muted/50 px-3 py-2.5">
                <dt className="text-xs text-muted-foreground">{deducting ? "Removes" : "Costs"}</dt>
                <dd className="font-heading text-2xl font-semibold tabular-nums text-primary">
                  {total ? <NumberTicker value={total} className="text-current" /> : "–"}
                </dd>
              </div>
            </dl>
            {includesCreators && !deducting && (
              <p className="flex max-w-[17rem] gap-1.5 text-xs">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
                <span>
                  Creators can withdraw these coins as money
                  {withdrawalMinor && coins ? `, ${formatMinor(Math.round(coins * withdrawalMinor), "INR")} each` : ""}.
                </span>
              </p>
            )}
          </aside>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-muted/40 px-5 py-3">
          <p className={cn("text-sm", error ? "text-muted-foreground" : "text-foreground")}>
            {error ?? (deducting ? "Never takes the balance below zero." : "Each recipient gets a notification.")}
          </p>
          <Button
            variant={deducting ? "destructive" : "default"}
            disabled={Boolean(error) || sending}
            onClick={() => (bulk ? setConfirming(true) : send())}
          >
            {deducting ? <CircleMinus aria-hidden /> : <Gift aria-hidden />}
            {sending ? "Sending…" : cta}
          </Button>
        </div>
      </section>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Send {coins ? count(coins) : 0} coins to {reach ? count(reach) : 0} accounts?
            </DialogTitle>
            <DialogDescription>
              {`That's ${count(total)} coins in total, and every recipient gets a notification. It can't be undone in one step.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button onClick={send} disabled={sending}>
              {sending ? "Sending…" : `Send ${count(total)} coins`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </MotionConfig>
  );
}

/* ───────────── History ───────────── */

function describeTarget(g: CoinGrant) {
  const roles = (g.target.roles ?? []).map((r) => ROLE_LABEL[r].toLowerCase()).join(" and ");
  if (g.target.mode === "users") {
    const names = (g.target.users ?? []).map((u) => u.name ?? "someone");
    const more = (g.target.userCount ?? 0) - names.length;
    return names.join(", ") + (more > 0 ? ` and ${more} more` : "");
  }
  if (g.target.mode === "all") return `all ${roles}`;
  const s = g.target.segment!;
  const label =
    s.kind === "joined_within"
      ? `joined in the last ${s.days} days`
      : s.kind === "no_spend_within"
        ? `haven't spent in ${s.days} days`
        : "never bought coins";
  return `${roles} who ${label}`;
}

function History({ refreshKey }: { refreshKey: number }) {
  const [grants, setGrants] = useState<CoinGrant[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await api.listGrants();
    if (r.ok && r.data) {
      setGrants(r.data.grants);
      setCursor(r.data.nextCursor);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load, refreshKey]);

  // While a bulk grant runs, its progress refreshes every two seconds.
  const running = grants?.some((g) => g.status === "running");
  useEffect(() => {
    if (!running) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [running, load]);

  const more = async () => {
    if (!cursor) return;
    const r = await api.listGrants(cursor);
    if (r.ok && r.data) {
      setGrants((g) => [...(g ?? []), ...r.data!.grants]);
      setCursor(r.data.nextCursor);
    }
  };

  const resume = async (id: string) => {
    const r = await api.resumeGrant(id);
    toast(r.ok ? "Resumed — anyone already paid is skipped" : (r.error ?? "Couldn't resume"));
    load();
  };

  return (
    <section className="rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <h2 className="text-sm font-semibold">History</h2>
        <Button size="sm" variant="ghost" onClick={load}>
          <RotateCw aria-hidden />
          Refresh
        </Button>
      </div>
      {!grants ? (
        <div className="space-y-2 p-5">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
      ) : grants.length === 0 ? (
        <p className="px-5 pt-2 pb-6 text-sm text-muted-foreground">Nothing sent yet. Coins you give or remove show up here.</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {grants.map((g) => {
            const pct = g.recipients ? Math.round((g.processed / g.recipients) * 100) : 100;
            const deduct = g.kind === "deduct";
            return (
              <li key={g.id} className="grid gap-2 px-5 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center sm:gap-4">
                <span
                  className={cn(
                    "grid size-9 place-items-center rounded-lg",
                    deduct ? "bg-destructive/10 text-destructive" : "bg-accent text-primary",
                  )}
                >
                  {deduct ? <CircleMinus className="size-4" aria-hidden /> : <Gift className="size-4" aria-hidden />}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm">
                    <span className={cn("font-mono font-medium tabular-nums", deduct ? "text-destructive" : "text-primary")}>
                      {deduct ? "−" : "+"}
                      {count(g.amount)}
                    </span>{" "}
                    {deduct ? "from" : "to"} {describeTarget(g)}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {g.message ? `“${g.message}” ` : ""}by {g.createdBy?.name ?? "an admin"}, {relativeTime(g.createdAt)}
                  </p>
                  {g.status === "running" && (
                    <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted" aria-label={`${pct}% sent`}>
                      <motion.div className="h-full bg-primary" animate={{ width: `${pct}%` }} transition={{ duration: 0.4 }} />
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 text-sm sm:justify-end">
                  {g.status === "interrupted" ? (
                    <>
                      <Badge variant="outline">
                        {count(g.processed)} of {count(g.recipients)} paid
                      </Badge>
                      <Button size="sm" variant="outline" onClick={() => resume(g.id)}>
                        <Play aria-hidden />
                        Resume
                      </Button>
                    </>
                  ) : g.status === "running" ? (
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      {count(g.processed)} / {count(g.recipients)}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {count(g.processed)} {g.processed === 1 ? "account" : "accounts"}, {count(g.totalCredits)} coins
                      {g.failed ? `, ${g.failed} failed` : ""}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {cursor && (
        <div className="px-5 pb-4">
          <Button size="sm" variant="ghost" onClick={more}>
            Show older
          </Button>
        </div>
      )}
    </section>
  );
}

/* ───────────── Page ───────────── */

export default function BonusPage() {
  const [withdrawalMinor, setWithdrawalMinor] = useState<number | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    // Paise per coin a creator cashes out at, for the "withdrawable as money" warnings.
    api.getCoinSettings().then(
      (r) => r.ok && r.data && setWithdrawalMinor(r.data.withdrawalRate.amountMinor / r.data.withdrawalRate.credits),
    );
  }, []);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Bonus coins</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          Give free coins to new accounts, to people you choose, or to everyone at once.
        </p>
      </header>
      <WelcomeBonus withdrawalMinor={withdrawalMinor} />
      <Composer withdrawalMinor={withdrawalMinor} onSent={() => setRefreshKey((k) => k + 1)} />
      <History refreshKey={refreshKey} />
    </div>
  );
}
