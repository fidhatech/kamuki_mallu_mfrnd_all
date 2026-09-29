"use client";

import { useCallback, useEffect, useState } from "react";
import { MotionConfig, motion } from "motion/react";
import { Copy, Dices, Eye, EyeOff, KeyRound, Pencil, Plus, RotateCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Segmented } from "../../components/Segmented";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../components/ui/empty";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { MagicCard } from "../../components/ui/magic-card";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "../../components/ui/sheet";
import { Skeleton } from "../../components/ui/skeleton";
import { Switch } from "../../components/ui/switch";
import { api } from "../../lib/api";
import { cacheGet, cacheKey, cacheSet } from "../../lib/pageCache";
import { cn } from "../../lib/utils";
import type { BypassNumber } from "../../lib/types";

type BypassRole = BypassNumber["role"];

interface FormState {
  phone: string;
  code: string;
  role: BypassRole;
  name: string;
  note: string;
  isActive: boolean;
  expiresAt: string;
}

const emptyForm: FormState = {
  phone: "",
  code: "",
  role: "user",
  name: "",
  note: "",
  isActive: true,
  expiresAt: "",
};

const ROLE_LABEL: Record<BypassRole, string> = { user: "User", service_provider: "Creator" };

// Mirrors what the backend accepts, so the form says what's wrong before a round-trip does.
const PHONE_RE = /^\+?\d{8,15}$/;
const CODE_RE = /^\d{4,8}$/;

const DAY = 86_400_000;

/** "Expires in 3 days", "Expired 2 days ago", "No expiry" — the state an operator acts on. */
function expiryText(expiresAt: string | null): { text: string; expired: boolean } {
  if (!expiresAt) return { text: "No expiry", expired: false };
  const diff = new Date(expiresAt).getTime() - Date.now();
  const days = Math.round(Math.abs(diff) / DAY);
  const date = new Date(expiresAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  if (diff <= 0) return { text: days === 0 ? `Expired today (${date})` : `Expired ${days}d ago (${date})`, expired: true };
  return { text: days === 0 ? `Expires today (${date})` : `Expires in ${days}d (${date})`, expired: false };
}

const randomCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");

/* ───────────── Pass card ───────────── */

function PassCard({
  entry,
  bypassEnabled,
  index,
  onToggle,
  onEdit,
  onDelete,
}: {
  entry: BypassNumber;
  bypassEnabled: boolean;
  index: number;
  onToggle: (entry: BypassNumber, isActive: boolean) => Promise<void>;
  onEdit: (entry: BypassNumber) => void;
  onDelete: (entry: BypassNumber) => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const [toggling, setToggling] = useState(false);
  const expiry = expiryText(entry.expiresAt);
  const works = bypassEnabled && entry.isActive && !expiry.expired;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(entry.code);
      toast.success(`Code for ${entry.phone} copied`);
    } catch {
      toast.error("Couldn't copy — select the code instead");
    }
  };

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: Math.min(index, 8) * 0.04, ease: "easeOut" }}
    >
      <MagicCard
        className={cn("h-full rounded-xl ring-1 ring-border", !works && "opacity-75")}
        gradientFrom="var(--ring)"
        gradientTo="var(--primary)"
        gradientColor="var(--ring)"
        gradientOpacity={0.1}
        gradientSize={220}
      >
        <div className="flex h-full flex-col p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{entry.name}</p>
              <p className="mt-0.5 font-mono text-sm text-muted-foreground">{entry.phone}</p>
            </div>
            <Badge variant="outline">{ROLE_LABEL[entry.role]}</Badge>
          </div>

          {/* The code is the thing someone actually needs from this card — big, copyable, and
           * hidden by default so a screen-share doesn't hand it out. */}
          <div className="mt-4 flex items-center gap-1 rounded-lg bg-muted/70 py-1.5 pr-1.5 pl-3">
            <span className="flex-1 font-mono text-xl tracking-[0.3em] tabular-nums" aria-label={revealed ? undefined : "Code hidden"}>
              {revealed ? entry.code : "•".repeat(entry.code.length)}
            </span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={revealed ? "Hide code" : "Show code"}
              aria-pressed={revealed}
              onClick={() => setRevealed((v) => !v)}
            >
              {revealed ? <EyeOff /> : <Eye />}
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label="Copy code" onClick={copy}>
              <Copy />
            </Button>
          </div>

          {entry.note && <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{entry.note}</p>}

          <div className="mt-auto pt-4">
            <p className={cn("text-xs", expiry.expired ? "text-foreground" : "text-muted-foreground")}>
              {expiry.text}
            </p>
            <div className="mt-3 flex items-center gap-2 border-t border-border pt-3">
              <Switch
                id={`active-${entry.id}`}
                checked={entry.isActive}
                disabled={toggling}
                onCheckedChange={async (checked) => {
                  setToggling(true);
                  await onToggle(entry, checked);
                  setToggling(false);
                }}
              />
              <Label htmlFor={`active-${entry.id}`} className="flex-1 text-sm font-normal">
                {entry.isActive ? "Accepting its code" : "Paused"}
              </Label>
              <Button size="icon-sm" variant="ghost" aria-label={`Edit ${entry.name}`} onClick={() => onEdit(entry)}>
                <Pencil />
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Delete ${entry.name}`}
                className="text-muted-foreground hover:text-destructive"
                onClick={() => onDelete(entry)}
              >
                <Trash2 />
              </Button>
            </div>
          </div>
        </div>
      </MagicCard>
    </motion.li>
  );
}

/* ───────────── Create / edit sheet ───────────── */

function PassSheet({
  open,
  editing,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  /** null creates a new number; an entry edits it (its phone is fixed). */
  editing: BypassNumber | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setForm(
      editing
        ? {
            phone: editing.phone,
            code: editing.code,
            role: editing.role,
            name: editing.name,
            note: editing.note ?? "",
            isActive: editing.isActive,
            expiresAt: editing.expiresAt ? editing.expiresAt.slice(0, 10) : "",
          }
        : { ...emptyForm, code: randomCode() },
    );
  }, [open, editing]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const phoneOk = PHONE_RE.test(form.phone);
  const codeOk = CODE_RE.test(form.code);
  const valid = phoneOk && codeOk && form.name.trim().length > 0;

  const save = async () => {
    if (!valid) return;
    setSaving(true);
    const body = {
      code: form.code,
      role: form.role,
      name: form.name.trim(),
      note: form.note.trim() || null,
      isActive: form.isActive,
      expiresAt: form.expiresAt || null,
    };
    const res = editing
      ? await api.updateBypassNumber(editing.id, body)
      : await api.createBypassNumber({ ...body, phone: form.phone, note: body.note ?? undefined });
    setSaving(false);
    if (!res.ok) {
      toast.error(res.error ?? (editing ? "Failed to save changes" : "Failed to add number"));
      return;
    }
    toast.success(editing ? "Changes saved" : "Test number added");
    onOpenChange(false);
    onSaved();
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{editing ? `Edit ${editing.name}` : "Add a test number"}</SheetTitle>
          <SheetDescription>
            {editing
              ? "The phone number can't change. Delete this one and add another to use a different number."
              : "This number will sign in with the code below instead of an SMS."}
          </SheetDescription>
        </SheetHeader>

        <form
          id="pass-form"
          className="flex flex-1 flex-col gap-5 overflow-y-auto px-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bn-phone">Phone number</Label>
            <Input
              id="bn-phone"
              inputMode="tel"
              placeholder="+917869088589"
              value={form.phone}
              disabled={!!editing}
              aria-invalid={form.phone !== "" && !phoneOk}
              onChange={(e) => set("phone", e.target.value.replace(/\s/g, ""))}
              className="font-mono"
            />
            <p className="text-xs text-muted-foreground">A number without a country code is treated as Indian (+91).</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bn-code">Sign-in code</Label>
            <div className="flex gap-2">
              <Input
                id="bn-code"
                inputMode="numeric"
                value={form.code}
                aria-invalid={form.code !== "" && !codeOk}
                onChange={(e) => set("code", e.target.value.trim())}
                className="font-mono tracking-[0.25em]"
              />
              <Button type="button" variant="outline" onClick={() => set("code", randomCode())}>
                <Dices />
                New code
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">4 to 8 digits.</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label id="bn-role-label">Signs in as</Label>
            <Segmented
              labelledBy="bn-role-label"
              value={form.role}
              onChange={(role) => set("role", role)}
              options={[
                { value: "user", label: "User" },
                { value: "service_provider", label: "Creator" },
              ]}
              className="self-start"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bn-name">Name</Label>
            <Input
              id="bn-name"
              placeholder="Play Store reviewer"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bn-note">Note</Label>
            <Input
              id="bn-note"
              placeholder="Who it's for, optional"
              value={form.note}
              onChange={(e) => set("note", e.target.value)}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bn-expires">Stops working on</Label>
            <Input id="bn-expires" type="date" value={form.expiresAt} onChange={(e) => set("expiresAt", e.target.value)} />
            <p className="text-xs text-muted-foreground">Leave empty to keep it working until you pause it.</p>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
            <Label htmlFor="bn-active" className="font-normal">
              Accept its code now
            </Label>
            <Switch id="bn-active" checked={form.isActive} onCheckedChange={(checked) => set("isActive", checked)} />
          </div>
        </form>

        <SheetFooter className="flex-row justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="pass-form" disabled={!valid || saving}>
            {saving ? "Saving…" : editing ? "Save changes" : "Add number"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/* ───────────── Page ───────────── */

type BypassPage = { bypassEnabled: boolean; bypassNumbers: BypassNumber[] };
const BYPASS_KEY = cacheKey("bypass");

function BypassNumbers() {
  const [initial] = useState(() => cacheGet<BypassPage>(BYPASS_KEY));
  const [entries, setEntries] = useState<BypassNumber[]>(initial?.bypassNumbers ?? []);
  const [bypassEnabled, setBypassEnabled] = useState(initial?.bypassEnabled ?? true);
  const [loading, setLoading] = useState(!initial);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<BypassNumber | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BypassNumber | null>(null);

  const load = useCallback(async () => {
    const res = await api.bypassNumbers();
    if (res.ok && res.data) {
      setEntries(res.data.bypassNumbers);
      setBypassEnabled(res.data.bypassEnabled);
      cacheSet(BYPASS_KEY, res.data);
    } else {
      toast.error(res.error ?? "Failed to load bypass numbers");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const refresh = () => {
    setLoading(true);
    load();
  };

  const openCreate = () => {
    setEditing(null);
    setSheetOpen(true);
  };

  const openEdit = (entry: BypassNumber) => {
    setEditing(entry);
    setSheetOpen(true);
  };

  const toggle = async (entry: BypassNumber, isActive: boolean) => {
    const res = await api.updateBypassNumber(entry.id, {
      code: entry.code,
      role: entry.role,
      name: entry.name,
      note: entry.note,
      isActive,
      expiresAt: entry.expiresAt,
    });
    if (!res.ok) {
      toast.error(res.error ?? "Failed to update");
      return;
    }
    setEntries((prev) => prev.map((e) => (e.id === entry.id ? { ...e, isActive } : e)));
    toast.success(isActive ? `${entry.name} accepts its code again` : `${entry.name} paused`);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const res = await api.deleteBypassNumber(deleteTarget.id);
    if (res.ok) {
      toast.success("Test number deleted");
      setEntries((prev) => prev.filter((e) => e.id !== deleteTarget.id));
    } else {
      toast.error(res.error ?? "Failed to delete");
    }
    setDeleteTarget(null);
  };

  const working = entries.filter((e) => bypassEnabled && e.isActive && !expiryText(e.expiresAt).expired).length;

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-heading text-2xl font-semibold tracking-tight">Bypass numbers</h1>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Phone numbers that sign in to the app with a fixed code instead of an SMS. Use them for
              app-store reviewers, QA and local testing.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={refresh} disabled={loading}>
              <RotateCw className={cn(loading && "animate-spin")} />
              Refresh
            </Button>
            <Button size="sm" onClick={openCreate}>
              <Plus />
              Add a test number
            </Button>
          </div>
        </header>

        {!bypassEnabled && (
          <div role="status" className="rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-semibold">Bypass sign-in is switched off</p>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              None of these numbers can sign in right now, whatever each one is set to. Set{" "}
              <span className="font-mono text-xs">BYPASS_ENABLED=true</span> in the backend environment and restart
              to turn them back on.
            </p>
          </div>
        )}

        {entries.length > 0 && (
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">
              {working} of {entries.length}
            </span>{" "}
            can sign in right now
          </p>
        )}

        {loading && entries.length === 0 ? (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 3 }, (_, i) => (
              <li key={i}>
                <Skeleton className="h-60 rounded-xl" />
              </li>
            ))}
          </ul>
        ) : entries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card">
            <Empty className="py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <KeyRound />
                </EmptyMedia>
                <EmptyTitle>No test numbers yet</EmptyTitle>
                <EmptyDescription>
                  Add one before submitting the app for review, so the reviewer can sign in without a real SMS.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button size="sm" onClick={openCreate}>
                  <Plus />
                  Add a test number
                </Button>
              </EmptyContent>
            </Empty>
          </div>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {entries.map((e, i) => (
              <PassCard
                key={e.id}
                entry={e}
                index={i}
                bypassEnabled={bypassEnabled}
                onToggle={toggle}
                onEdit={openEdit}
                onDelete={setDeleteTarget}
              />
            ))}
          </ul>
        )}

        <PassSheet open={sheetOpen} editing={editing} onOpenChange={setSheetOpen} onSaved={load} />

        <Dialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete {deleteTarget?.name}?</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              {deleteTarget?.phone} will stop accepting its fixed code and will need a real SMS to sign in.
              This can&apos;t be undone. To stop it for a while instead, pause it.
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={confirmDelete}>
                <Trash2 />
                Delete
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </MotionConfig>
  );
}

export default function BypassNumbersPage() {
  return <BypassNumbers />;
}
