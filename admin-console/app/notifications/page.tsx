"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, Filter, RotateCw, Search, Send, Smartphone, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "../../components/ui/badge";
import { BorderBeam } from "../../components/ui/border-beam";
import { Button } from "../../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { NumberTicker } from "../../components/ui/number-ticker";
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
import { relativeTime } from "../../lib/format";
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

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/* ───────────── Status ───────────── */

function StatusLine({ status }: { status: PushStatus }) {
  if (status.configured) {
    return (
      <p className="mt-2 flex items-center gap-2 text-sm">
        <span className="relative flex size-2.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-40 motion-reduce:hidden" />
          <span className="relative inline-flex size-2.5 rounded-full bg-success" />
        </span>
        <span>
          Push is on, sending through Firebase project{" "}
          <span className="font-mono text-xs">{status.projectId}</span>.
        </span>
      </p>
    );
  }

  return (
    <div className="mt-4 max-w-2xl rounded-lg border border-border bg-card p-4">
      <p className="text-sm font-medium">Push is off</p>
      <p className="mt-1 text-sm text-muted-foreground">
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
    </div>
  );
}

function Reach({ status }: { status: PushStatus }) {
  const { total, usersWithDevices, byPlatform } = status.devices;
  const platforms = Object.entries(byPlatform).sort((a, b) => b[1] - a[1]);
  return (
    <section className="rounded-lg border border-border bg-card p-5">
      <h2 className="text-sm font-medium">Who can be reached</h2>
      <p className="mt-3 font-heading text-3xl font-semibold tracking-tight">
        {total ? <NumberTicker value={usersWithDevices} className="text-foreground" /> : 0}
        <span className="ml-2 font-sans text-base font-normal text-muted-foreground">
          {usersWithDevices === 1 ? "person" : "people"}
        </span>
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        on {plural(total, "registered device")}
        {platforms.length > 0 &&
          ` (${platforms.map(([p, n]) => `${n.toLocaleString()} ${p === "ios" ? "iOS" : "Android"}`).join(", ")})`}
        .
      </p>
      <p className="mt-4 text-xs text-muted-foreground">
        A device registers when someone signs in to the app. Signing out removes it, and devices
        Firebase reports as uninstalled are removed on the next send.
      </p>
    </section>
  );
}

/** One row per notification kind. The amber bar is the delivered share of devices tried. */
function Delivery({ status }: { status: PushStatus }) {
  const rows = status.last7Days.byType;
  const sent = status.last7Days.byOutcome.sent;
  const failedSends = status.last7Days.byOutcome.error?.sends ?? 0;
  const max = Math.max(1, ...rows.map((r) => r.sends));

  return (
    <section className="rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">Last 7 days</h2>
        <p className="text-xs text-muted-foreground">
          {sent ? `${plural(sent.delivered, "delivery", "deliveries")}, ${plural(sent.pruned, "dead device")} removed` : "Nothing delivered yet"}
          {failedSends > 0 && `, ${plural(failedSends, "failed send")}`}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          No notifications went out this week. They start once someone with the app registered gets a
          call, a message or a subscriber.
        </p>
      ) : (
        <table className="mt-4 w-full text-sm">
          <caption className="sr-only">Notifications sent per kind in the last 7 days</caption>
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="pb-2 font-normal">Kind</th>
              <th className="pb-2 text-right font-normal">Sends</th>
              <th className="pb-2 pl-4 text-right font-normal">Delivered</th>
              <th className="w-2/5 pb-2 pl-4 font-normal">
                <span className="sr-only">Volume</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.type} className="border-t border-border">
                <td className="py-2">{TYPE_LABELS[r.type] ?? r.type}</td>
                <td className="py-2 text-right tabular-nums">{r.sends.toLocaleString()}</td>
                <td className="py-2 pl-4 text-right tabular-nums">{r.delivered.toLocaleString()}</td>
                <td className="py-2 pl-4">
                  <div className="h-1.5 rounded-full bg-muted" aria-hidden>
                    <div
                      className="h-full rounded-full bg-chart-1 transition-[width] duration-700 motion-reduce:transition-none"
                      style={{ width: `${(r.sends / max) * 100}%` }}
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
    loadDevices(person.id);
    onSent();
  };

  return (
    <section className="relative overflow-hidden rounded-lg border border-border bg-card p-5">
      {sending && <BorderBeam duration={2.5} size={80} colorFrom="var(--chart-1)" colorTo="var(--ring)" />}
      <h2 className="text-sm font-medium">Send a test notification</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Goes to every device the person is signed in on. Use it to check a phone before a creator
        goes live.
      </p>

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
            <ul className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-lg border border-border bg-popover shadow-md animate-in fade-in slide-in-from-top-1 duration-150">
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
          <div className="flex items-center justify-between gap-2 rounded-md bg-muted px-3 py-2">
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

          <div className="space-y-2">
            <Label htmlFor="push-title">Title</Label>
            <Input
              id="push-title"
              value={title}
              maxLength={80}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Test notification"
            />
          </div>
          <div className="space-y-2">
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
            <Button onClick={send} disabled={sending || !configured || devices?.length === 0}>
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

function SendLog({ refreshKey }: { refreshKey: number }) {
  const [rows, setRows] = useState<PushLogEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<Cursor>(null);
  const [type, setType] = useState("all");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    const res = await api.pushLog({ type: type === "all" ? undefined : (type as PushType), limit: 50 });
    if (res.ok && res.data) {
      setRows(res.data.entries);
      setNextCursor(res.data.nextCursor);
    } else {
      toast.error(res.error ?? "Couldn't load the send log");
    }
    setLoading(false);
  }, [type]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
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
        <h2 className="mr-auto font-heading text-lg font-semibold tracking-tight">Send log</h2>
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
        <Button size="icon-sm" variant="ghost" onClick={load} aria-label="Refresh">
          <RotateCw />
        </Button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Notification</TableHead>
              <TableHead>To</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="text-right">Devices</TableHead>
              <TableHead className="text-right">Delivered</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!loading && rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="p-0">
                  <Empty className="py-10">
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <BellRing />
                      </EmptyMedia>
                      <EmptyTitle>Nothing sent yet</EmptyTitle>
                      <EmptyDescription>
                        Every notification shows up here for 30 days. Send a test above to see one.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell
                  className="font-mono text-xs whitespace-nowrap text-muted-foreground"
                  title={new Date(r.createdAt).toLocaleString()}
                >
                  {relativeTime(r.createdAt)}
                </TableCell>
                <TableCell className="text-sm whitespace-nowrap">{TYPE_LABELS[r.type] ?? r.type}</TableCell>
                <TableCell className="text-sm">
                  {r.user ? (
                    <span className="whitespace-nowrap">
                      {r.user.name}{" "}
                      <span className="font-mono text-xs text-muted-foreground">{r.user.phone}</span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{plural(r.recipientCount, "subscriber")}</span>
                  )}
                </TableCell>
                <TableCell>
                  <Badge variant={OUTCOME_BADGE[r.outcome]} title={r.error ?? undefined}>
                    {OUTCOME_LABELS[r.outcome]}
                  </Badge>
                  {r.prunedCount > 0 && (
                    <span className="ml-2 text-xs text-muted-foreground">{r.prunedCount} removed</span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.tokenCount}</TableCell>
                <TableCell className="text-right tabular-nums">{r.successCount}</TableCell>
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
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const loadStatus = useCallback(async () => {
    const res = await api.pushStatus();
    if (res.ok && res.data) setStatus(res.data);
    else toast.error(res.error ?? "Couldn't load notification status");
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadStatus();
  }, [loadStatus, refreshKey]);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Notifications</h1>
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          The push notifications that ring a creator&apos;s phone for a call and tell people about
          messages, subscribers, withdrawals and new posts.
        </p>
        {status && <StatusLine status={status} />}
      </header>

      {status && (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="space-y-4">
            <Reach status={status} />
            <Delivery status={status} />
          </div>
          <TestSend configured={status.configured} onSent={() => setRefreshKey((k) => k + 1)} />
        </div>
      )}

      <SendLog refreshKey={refreshKey} />
    </div>
  );
}
