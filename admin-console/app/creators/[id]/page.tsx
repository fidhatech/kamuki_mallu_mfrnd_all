"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { ResolvedMedia } from "../../../components/ContentThumb";
import { CreatorAvatar } from "../../../components/CreatorAvatar";
import { CreatorContentPanel } from "../../../components/CreatorContentPanel";
import { CreatorSubscribersPanel } from "../../../components/CreatorSubscribersPanel";
import { Badge } from "../../../components/ui/badge";
import { BorderBeam } from "../../../components/ui/border-beam";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";
import { Switch } from "../../../components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { Textarea } from "../../../components/ui/textarea";
import { api } from "../../../lib/api";
import type { AccessRules, Availability, CreatorDetail, LiveStatus, Pricing } from "../../../lib/types";

// Same four-stream color mapping the Dashboard chart and the Subscribers tab's breakdown
// bar already use (calls -> chart-1, chat -> chart-2, content -> chart-3, subscriptions ->
// chart-4) — an admin who has seen either should read this bar without re-learning it.
const EARNINGS_SEGMENTS: { key: "calls" | "chat" | "content" | "subscriptions"; label: string; color: string }[] = [
  { key: "calls", label: "calls", color: "var(--chart-1)" },
  { key: "chat", label: "chat", color: "var(--chart-2)" },
  { key: "content", label: "content", color: "var(--chart-3)" },
  { key: "subscriptions", label: "subs", color: "var(--chart-4)" },
];

const CALL_PRICE_FIELDS = [
  { key: "audioPerMinute", label: "Audio", description: "Charged per minute of an audio call." },
  { key: "videoPerMinute", label: "Video", description: "Charged per minute of a video call." },
] as const satisfies { key: keyof Pricing; label: string; description: string }[];

const OTHER_PRICE_FIELDS = [
  { key: "chatPerMinute", label: "Chat", description: "Charged per minute of a timed chat session." },
  {
    key: "subscriptionWeekly",
    label: "Subscription",
    description: "Charged once per week — also what gates subscriber-only calls and chat.",
  },
] as const satisfies { key: keyof Pricing; label: string; description: string }[];

function PriceField({
  field,
  value,
  onChange,
}: {
  field: { key: keyof Pricing; label: string; description: string };
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={`price-${field.key}`}>{field.label}</FieldLabel>
      <FieldDescription>{field.description}</FieldDescription>
      <div className="relative">
        <Input
          id={`price-${field.key}`}
          type="number"
          min={0}
          step={1}
          value={value}
          onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))}
          className="pr-16 font-mono tabular-nums"
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
          coins
        </span>
      </div>
    </Field>
  );
}

function PricingForm({ detail, onSaved }: { detail: CreatorDetail; onSaved: () => void }) {
  const [draft, setDraft] = useState<Pricing>(detail.pricing);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(detail.pricing);
  }, [detail]);

  const ALL_PRICE_FIELDS = [...CALL_PRICE_FIELDS, ...OTHER_PRICE_FIELDS];
  const dirty = ALL_PRICE_FIELDS.some((f) => draft[f.key] !== detail.pricing[f.key]);

  const save = async () => {
    const body: Partial<Pricing> = {};
    for (const f of ALL_PRICE_FIELDS) {
      if (draft[f.key] !== detail.pricing[f.key]) body[f.key] = draft[f.key];
    }
    setSaving(true);
    const res = await api.overrideCreatorPricing(detail.userId, body);
    setSaving(false);
    toast(res.ok ? "Pricing updated" : (res.error ?? "Failed to update pricing"));
    if (res.ok) onSaved();
  };

  return (
    <Card>
      <CardContent className="pt-6">
        <FieldGroup>
          <FieldSet>
            <FieldLegend variant="label">Calls</FieldLegend>
            <div className="grid gap-4 sm:grid-cols-2">
              {CALL_PRICE_FIELDS.map((f) => (
                <PriceField
                  key={f.key}
                  field={f}
                  value={draft[f.key]}
                  onChange={(v) => setDraft({ ...draft, [f.key]: v })}
                />
              ))}
            </div>
          </FieldSet>
          <FieldSeparator />
          <FieldSet>
            <FieldLegend variant="label">Chat &amp; subscription</FieldLegend>
            <div className="grid gap-4 sm:grid-cols-2">
              {OTHER_PRICE_FIELDS.map((f) => (
                <PriceField
                  key={f.key}
                  field={f}
                  value={draft[f.key]}
                  onChange={(v) => setDraft({ ...draft, [f.key]: v })}
                />
              ))}
            </div>
          </FieldSet>
          <Button className="self-start" disabled={!dirty || saving} onClick={save}>
            {saving ? "Saving…" : "Save pricing"}
          </Button>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

const ACCESS_FEATURES = ["audio", "video", "chat"] as const satisfies (keyof AccessRules)[];

function AccessForm({ detail, onSaved }: { detail: CreatorDetail; onSaved: () => void }) {
  const [draft, setDraft] = useState<AccessRules>(detail.access);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(detail.access);
  }, [detail]);

  const dirty = ACCESS_FEATURES.some((f) => draft[f] !== detail.access[f]);

  const save = async () => {
    const body: Partial<AccessRules> = {};
    for (const f of ACCESS_FEATURES) {
      if (draft[f] !== detail.access[f]) body[f] = draft[f];
    }
    setSaving(true);
    const res = await api.overrideCreatorAccess(detail.userId, body);
    setSaving(false);
    toast(res.ok ? "Access updated" : (res.error ?? "Failed to update access"));
    if (res.ok) onSaved();
  };

  return (
    <Card>
      <CardContent className="pt-6">
        <FieldGroup>
          {ACCESS_FEATURES.map((f) => (
            <Field key={f} orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={`access-${f}`} className="capitalize">
                  {f}
                </FieldLabel>
                <FieldDescription>
                  {draft[f] === "subscribers_only" ? "Restricted to subscribers" : "Open to everyone"}
                </FieldDescription>
              </FieldContent>
              <Switch
                id={`access-${f}`}
                aria-label={`${f} subscribers only`}
                checked={draft[f] === "subscribers_only"}
                onCheckedChange={(checked) =>
                  setDraft({ ...draft, [f]: checked ? "subscribers_only" : "open" })
                }
              />
            </Field>
          ))}
          <Button className="self-start" disabled={!dirty || saving} onClick={save}>
            {saving ? "Saving…" : "Save access"}
          </Button>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

const AVAILABILITY_FIELDS = [
  { key: "acceptingCalls", label: "Accepting calls" },
  { key: "acceptingChats", label: "Accepting chats" },
] as const satisfies { key: keyof Availability; label: string }[];

function AvailabilityForm({ detail, onSaved }: { detail: CreatorDetail; onSaved: () => void }) {
  const [draft, setDraft] = useState<Availability>(detail.availability);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(detail.availability);
  }, [detail]);

  const dirty = AVAILABILITY_FIELDS.some((f) => draft[f.key] !== detail.availability[f.key]);

  const save = async () => {
    const body: Partial<Availability> = {};
    for (const f of AVAILABILITY_FIELDS) {
      if (draft[f.key] !== detail.availability[f.key]) body[f.key] = draft[f.key];
    }
    setSaving(true);
    const res = await api.overrideCreatorAvailability(detail.userId, body);
    setSaving(false);
    toast(res.ok ? "Availability updated" : (res.error ?? "Failed to update availability"));
    if (res.ok) onSaved();
  };

  return (
    <Card>
      <CardContent className="pt-6">
        <FieldGroup>
          {AVAILABILITY_FIELDS.map((f) => (
            <Field key={f.key} orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor={`avail-${f.key}`}>{f.label}</FieldLabel>
              </FieldContent>
              <Switch
                id={`avail-${f.key}`}
                checked={draft[f.key]}
                onCheckedChange={(checked) => setDraft({ ...draft, [f.key]: checked })}
              />
            </Field>
          ))}
          <Button className="self-start" disabled={!dirty || saving} onClick={save}>
            {saving ? "Saving…" : "Save availability"}
          </Button>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

/** Read-only facts the edit form below doesn't surface: the cover photo, and
 * date of birth / age (the form only ever writes the former — a birth date
 * is set once at signup and never re-collected here). */
function ProfileSummary({ detail }: { detail: CreatorDetail }) {
  const rows = [
    {
      label: "Date of birth",
      value: detail.dateOfBirth
        ? new Date(detail.dateOfBirth).toLocaleDateString(undefined, {
            year: "numeric",
            month: "long",
            day: "numeric",
          })
        : "Not set",
    },
    { label: "Age", value: detail.age != null ? String(detail.age) : "—", mono: true },
    { label: "Languages", value: detail.languages.length ? detail.languages.join(", ") : "—" },
    { label: "Categories", value: detail.categories.length ? detail.categories.join(", ") : "—" },
  ];

  return (
    <Card className="overflow-hidden">
      {detail.coverPhotoId && (
        <ResolvedMedia mediaId={detail.coverPhotoId} className="h-40 w-full rounded-none" />
      )}
      <CardContent className="divide-y divide-border/70 pt-6 text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
            <span className="text-muted-foreground">{r.label}</span>
            <span className={r.mono ? "font-mono tabular-nums" : undefined}>{r.value}</span>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

const GENDERS = ["female", "male", "other"] as const;

function ProfileForm({ detail, onSaved }: { detail: CreatorDetail; onSaved: () => void }) {
  const [displayName, setDisplayName] = useState(detail.displayName ?? "");
  const [bio, setBio] = useState(detail.bio ?? "");
  const [gender, setGender] = useState(detail.gender);
  const [languages, setLanguages] = useState(detail.languages.join(", "));
  const [categories, setCategories] = useState(detail.categories.join(", "));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDisplayName(detail.displayName ?? "");
    setBio(detail.bio ?? "");
    setGender(detail.gender);
    setLanguages(detail.languages.join(", "));
    setCategories(detail.categories.join(", "));
  }, [detail]);

  const dirty =
    displayName !== (detail.displayName ?? "") ||
    bio !== (detail.bio ?? "") ||
    gender !== detail.gender ||
    languages !== detail.languages.join(", ") ||
    categories !== detail.categories.join(", ");

  const save = async () => {
    const body: Record<string, unknown> = {};
    if (displayName !== (detail.displayName ?? "")) body.displayName = displayName;
    if (bio !== (detail.bio ?? "")) body.bio = bio;
    if (gender !== detail.gender && gender) body.gender = gender;
    if (languages !== detail.languages.join(", ")) {
      body.languages = languages.split(",").map((s) => s.trim()).filter(Boolean);
    }
    if (categories !== detail.categories.join(", ")) {
      body.categories = categories.split(",").map((s) => s.trim()).filter(Boolean);
    }

    setSaving(true);
    const res = await api.overrideCreatorProfile(detail.userId, body);
    setSaving(false);
    toast(res.ok ? "Profile updated" : (res.error ?? "Failed to update profile"));
    if (res.ok) onSaved();
  };

  return (
    <Card>
      <CardContent className="pt-6">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="profile-display-name">Display name</FieldLabel>
            <Input
              id="profile-display-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="profile-bio">Bio</FieldLabel>
            <Textarea id="profile-bio" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel id="profile-gender-label">Gender</FieldLabel>
            <div className="flex gap-2" aria-labelledby="profile-gender-label">
              {GENDERS.map((g) => (
                <Button
                  key={g}
                  type="button"
                  size="sm"
                  variant={gender === g ? "default" : "outline"}
                  onClick={() => setGender(g)}
                  className="capitalize"
                >
                  {g}
                </Button>
              ))}
            </div>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="profile-languages">Languages</FieldLabel>
              <FieldDescription>Comma-separated.</FieldDescription>
              <Input
                id="profile-languages"
                value={languages}
                onChange={(e) => setLanguages(e.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="profile-categories">Categories</FieldLabel>
              <FieldDescription>Comma-separated.</FieldDescription>
              <Input
                id="profile-categories"
                value={categories}
                onChange={(e) => setCategories(e.target.value)}
              />
            </Field>
          </div>
          <Button className="self-start" disabled={!dirty || saving} onClick={save}>
            {saving ? "Saving…" : "Save profile"}
          </Button>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

function CreatorDetailPage({ id }: { id: string }) {
  const [detail, setDetail] = useState<CreatorDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveStatus | null>(null);
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [sampleUrl, setSampleUrl] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    const res = await api.adminCreatorDetail(id);
    if (res.ok && res.data) {
      setDetail(res.data);
      setLoadError(null);
    } else {
      const message = res.error ?? "Failed to load creator";
      setLoadError(message);
      toast.error(message);
    }
  }, [id]);

  const loadLive = useCallback(async () => {
    const res = await api.adminCreatorLiveStatus(id);
    if (res.ok && res.data) setLive(res.data);
    // Live status is polled every 5s — a transient failure here isn't worth a toast on
    // every tick; the card just holds its last-known value until the next poll succeeds.
  }, [id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadLive();
    const t = setInterval(loadLive, 5000);
    return () => clearInterval(t);
  }, [loadLive]);

  const suspend = async () => {
    if (!reason.trim()) return;
    const res = await api.suspendCreator(id, reason.trim());
    toast(res.ok ? "Suspended" : (res.error ?? "Failed to suspend"));
    setSuspendOpen(false);
    setReason("");
    loadDetail();
  };

  const restore = async () => {
    const res = await api.restoreCreator(id);
    toast(res.ok ? "Restored" : (res.error ?? "Failed to restore"));
    loadDetail();
  };

  const playSample = async () => {
    if (!detail?.verification.voiceSampleId) return;
    const res = await api.viewUrl(detail.verification.voiceSampleId);
    if (res.ok && res.data) setSampleUrl(res.data.url);
  };

  if (loadError && !detail) {
    return <p className="text-destructive">{loadError}</p>;
  }
  if (!detail) return <p className="text-muted-foreground">Loading…</p>;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <CreatorAvatar
              profilePhotoId={detail.profilePhotoId}
              label={detail.displayName ?? detail.name ?? detail.userId}
              size="lg"
            />
            <div>
              <CardTitle className="text-2xl font-semibold tracking-tight">
                {detail.displayName ?? detail.name ?? detail.userId}
              </CardTitle>
              <p className="mt-1.5 font-mono text-sm text-muted-foreground">{detail.phone}</p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <Badge variant={detail.live ? "success" : "destructive"}>
                  {detail.live ? "live" : "suspended"}
                </Badge>
                <Badge variant="outline">verification: {detail.verification.state}</Badge>
              </div>
              {!detail.live && detail.verification.rejectionReason && (
                <p className="mt-2 text-sm text-destructive">
                  Reason: {detail.verification.rejectionReason}
                </p>
              )}
            </div>
          </div>
          {detail.live ? (
            <Button variant="destructive" onClick={() => setSuspendOpen(true)}>
              Suspend
            </Button>
          ) : (
            <Button variant="secondary" onClick={restore}>
              Restore
            </Button>
          )}
        </CardHeader>
        {detail.verification.voiceSampleId && (
          <CardContent>
            {sampleUrl ? (
              <audio controls src={sampleUrl} className="w-full" />
            ) : (
              <Button variant="outline" size="sm" onClick={playSample}>
                Load voice sample
              </Button>
            )}
          </CardContent>
        )}
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="relative overflow-hidden">
          {(live?.call || live?.chat) && <BorderBeam className="opacity-70" />}
          <CardHeader>
            <CardTitle className="text-sm">Live status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <Badge variant={live?.online ? "success" : "outline"}>
              {live?.online ? "online" : "offline"}
            </Badge>
            {live?.call && (
              <div className="rounded-lg border border-border p-2 font-mono text-xs">
                On a {live.call.callType} call with {live.call.otherPartyId} · {live.call.status} ·{" "}
                {live.call.minutesBilled} min billed · rate {live.call.ratePerMinuteSnapshot}/min
              </div>
            )}
            {live?.chat && (
              <div className="rounded-lg border border-border p-2 font-mono text-xs">
                In a chat session with {live.chat.otherPartyId} · {live.chat.status} ·{" "}
                {live.chat.minutesBilled} min billed · rate {live.chat.ratePerMinuteSnapshot}/min
              </div>
            )}
            {live && !live.call && !live.chat && (
              <p className="text-muted-foreground">Not on a call or in a chat right now.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Earnings &amp; wallet</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <p className="text-xs text-muted-foreground">Total earned, all time</p>
              <p className="font-heading text-3xl font-semibold tracking-tight tabular-nums">
                {detail.earnings.totals.total.toLocaleString("en-IN")}
              </p>
            </div>

            {detail.earnings.totals.total > 0 && (
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
                {EARNINGS_SEGMENTS.map((seg) => {
                  const value = detail.earnings.totals[seg.key];
                  const pct = (value / detail.earnings.totals.total) * 100;
                  if (pct <= 0) return null;
                  return (
                    <div key={seg.key} style={{ width: `${pct}%`, background: seg.color }} className="h-full" />
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-2 gap-y-1.5 text-sm">
              {EARNINGS_SEGMENTS.map((seg) => (
                <div key={seg.key} className="col-span-2 grid grid-cols-subgrid items-center">
                  <span className="flex items-center gap-1.5 text-muted-foreground">
                    <span className="inline-block size-1.5 rounded-full" style={{ background: seg.color }} />
                    {seg.label}
                  </span>
                  <span className="text-right font-mono tabular-nums">
                    {detail.earnings.totals[seg.key].toLocaleString("en-IN")}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-baseline justify-between border-t border-border pt-3 text-sm">
              <span className="text-muted-foreground">Wallet balance</span>
              <span className="font-mono tabular-nums">{detail.earnings.balance.toLocaleString("en-IN")}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="subscribers" className="gap-4">
        <TabsList variant="line">
          <TabsTrigger value="subscribers">Subscribers</TabsTrigger>
          <TabsTrigger value="pricing">Pricing</TabsTrigger>
          <TabsTrigger value="access">Access</TabsTrigger>
          <TabsTrigger value="availability">Availability</TabsTrigger>
          <TabsTrigger value="profile">Profile</TabsTrigger>
        </TabsList>
        <TabsContent value="subscribers">
          <CreatorSubscribersPanel creatorId={detail.userId} />
        </TabsContent>
        <TabsContent value="pricing">
          <PricingForm detail={detail} onSaved={loadDetail} />
        </TabsContent>
        <TabsContent value="access">
          <AccessForm detail={detail} onSaved={loadDetail} />
        </TabsContent>
        <TabsContent value="availability">
          <AvailabilityForm detail={detail} onSaved={loadDetail} />
        </TabsContent>
        <TabsContent value="profile" className="space-y-4">
          <ProfileSummary detail={detail} />
          <ProfileForm detail={detail} onSaved={loadDetail} />
          <CreatorContentPanel creatorId={detail.userId} />
        </TabsContent>
      </Tabs>

      <Dialog open={suspendOpen} onOpenChange={setSuspendOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Suspend this creator</DialogTitle>
          </DialogHeader>
          <Textarea
            placeholder="Reason the creator will see — required"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setSuspendOpen(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={!reason.trim()} onClick={suspend}>
              Suspend
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function CreatorDetailRoute() {
  const params = useParams<{ id: string }>();
  return <CreatorDetailPage id={params.id} />;
}
