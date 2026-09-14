"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { AuthedShell } from "../../../components/AuthedShell";
import { ResolvedMedia } from "../../../components/ContentThumb";
import { CreatorAvatar } from "../../../components/CreatorAvatar";
import { CreatorContentPanel } from "../../../components/CreatorContentPanel";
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
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { Switch } from "../../../components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { Textarea } from "../../../components/ui/textarea";
import { api } from "../../../lib/api";
import type { AccessRules, Availability, CreatorDetail, LiveStatus, Pricing } from "../../../lib/types";

const PRICE_FIELDS = [
  { key: "audioPerMinute", label: "Audio / min" },
  { key: "videoPerMinute", label: "Video / min" },
  { key: "chatPerMinute", label: "Chat / min" },
  { key: "subscriptionWeekly", label: "Subscription / week" },
] as const satisfies { key: keyof Pricing; label: string }[];

function PricingForm({ detail, onSaved }: { detail: CreatorDetail; onSaved: () => void }) {
  const [draft, setDraft] = useState<Pricing>(detail.pricing);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(detail.pricing);
  }, [detail]);

  const dirty = PRICE_FIELDS.some((f) => draft[f.key] !== detail.pricing[f.key]);

  const save = async () => {
    const body: Partial<Pricing> = {};
    for (const f of PRICE_FIELDS) {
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
      <CardContent className="grid gap-4 pt-6 sm:grid-cols-2">
        {PRICE_FIELDS.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`price-${f.key}`}>{f.label}</Label>
            <Input
              id={`price-${f.key}`}
              type="number"
              min={0}
              step={1}
              value={draft[f.key]}
              onChange={(e) =>
                setDraft({ ...draft, [f.key]: e.target.value === "" ? 0 : Number(e.target.value) })
              }
            />
          </div>
        ))}
        <div className="sm:col-span-2">
          <Button disabled={!dirty || saving} onClick={save}>
            {saving ? "Saving…" : "Save pricing"}
          </Button>
        </div>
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
      <CardContent className="space-y-4 pt-6">
        {ACCESS_FEATURES.map((f) => (
          <div key={f} className="flex items-center justify-between">
            <div>
              <Label htmlFor={`access-${f}`} className="text-sm font-medium capitalize">
                {f}
              </Label>
              <p className="text-xs text-muted-foreground">
                {draft[f] === "subscribers_only" ? "Restricted to subscribers" : "Open to everyone"}
              </p>
            </div>
            <Switch
              id={`access-${f}`}
              aria-label={`${f} subscribers only`}
              checked={draft[f] === "subscribers_only"}
              onCheckedChange={(checked) =>
                setDraft({ ...draft, [f]: checked ? "subscribers_only" : "open" })
              }
            />
          </div>
        ))}
        <Button disabled={!dirty || saving} onClick={save}>
          {saving ? "Saving…" : "Save access"}
        </Button>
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
      <CardContent className="space-y-4 pt-6">
        {AVAILABILITY_FIELDS.map((f) => (
          <div key={f.key} className="flex items-center justify-between">
            <Label htmlFor={`avail-${f.key}`} className="text-sm font-medium">
              {f.label}
            </Label>
            <Switch
              id={`avail-${f.key}`}
              checked={draft[f.key]}
              onCheckedChange={(checked) => setDraft({ ...draft, [f.key]: checked })}
            />
          </div>
        ))}
        <Button disabled={!dirty || saving} onClick={save}>
          {saving ? "Saving…" : "Save availability"}
        </Button>
      </CardContent>
    </Card>
  );
}

/** Read-only facts the edit form below doesn't surface: the cover photo, and
 * date of birth / age (the form only ever writes the former — a birth date
 * is set once at signup and never re-collected here). */
function ProfileSummary({ detail }: { detail: CreatorDetail }) {
  return (
    <Card className="overflow-hidden">
      {detail.coverPhotoId && (
        <ResolvedMedia mediaId={detail.coverPhotoId} className="h-40 w-full rounded-none" />
      )}
      <CardContent className="grid grid-cols-2 gap-y-2 pt-6 text-sm sm:grid-cols-4">
        <span className="text-muted-foreground">Date of birth</span>
        <span className="col-span-3">
          {detail.dateOfBirth
            ? new Date(detail.dateOfBirth).toLocaleDateString(undefined, {
                year: "numeric",
                month: "long",
                day: "numeric",
              })
            : "Not set"}
        </span>
        <span className="text-muted-foreground">Age</span>
        <span className="col-span-3">{detail.age ?? "—"}</span>
        <span className="text-muted-foreground">Languages</span>
        <span className="col-span-3">
          {detail.languages.length ? detail.languages.join(", ") : "—"}
        </span>
        <span className="text-muted-foreground">Categories</span>
        <span className="col-span-3">
          {detail.categories.length ? detail.categories.join(", ") : "—"}
        </span>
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
      <CardContent className="space-y-4 pt-6">
        <div className="space-y-1.5">
          <Label htmlFor="profile-display-name">Display name</Label>
          <Input
            id="profile-display-name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="profile-bio">Bio</Label>
          <Textarea id="profile-bio" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label id="profile-gender-label">Gender</Label>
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
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="profile-languages">Languages (comma-separated)</Label>
          <Input
            id="profile-languages"
            value={languages}
            onChange={(e) => setLanguages(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="profile-categories">Categories (comma-separated)</Label>
          <Input
            id="profile-categories"
            value={categories}
            onChange={(e) => setCategories(e.target.value)}
          />
        </div>
        <Button disabled={!dirty || saving} onClick={save}>
          {saving ? "Saving…" : "Save profile"}
        </Button>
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
              <CardTitle className="text-xl">
                {detail.displayName ?? detail.name ?? detail.userId}
              </CardTitle>
              <p className="mt-1 font-mono text-sm text-muted-foreground">{detail.phone}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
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
          <CardContent className="grid grid-cols-2 gap-y-1 font-mono text-sm">
            <span className="text-muted-foreground">Wallet balance</span>
            <span className="text-right">{detail.earnings.balance.toLocaleString()}</span>
            <span className="text-muted-foreground">Calls</span>
            <span className="text-right">{detail.earnings.totals.calls.toLocaleString()}</span>
            <span className="text-muted-foreground">Chat</span>
            <span className="text-right">{detail.earnings.totals.chat.toLocaleString()}</span>
            <span className="text-muted-foreground">Content</span>
            <span className="text-right">{detail.earnings.totals.content.toLocaleString()}</span>
            <span className="text-muted-foreground">Subscriptions</span>
            <span className="text-right">
              {detail.earnings.totals.subscriptions.toLocaleString()}
            </span>
            <span className="font-semibold text-foreground">Total earned</span>
            <span className="text-right font-semibold">
              {detail.earnings.totals.total.toLocaleString()}
            </span>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="pricing">
        <TabsList>
          <TabsTrigger value="pricing">Pricing</TabsTrigger>
          <TabsTrigger value="access">Access</TabsTrigger>
          <TabsTrigger value="availability">Availability</TabsTrigger>
          <TabsTrigger value="profile">Profile</TabsTrigger>
        </TabsList>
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
  return (
    <AuthedShell>
      <CreatorDetailPage id={params.id} />
    </AuthedShell>
  );
}
