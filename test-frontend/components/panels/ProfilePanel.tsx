"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { acceptFor, uploadMedia } from "../../lib/upload";
import type { AccessMode, MediaKind, OwnProfile, Subscriber } from "../../lib/types";
import {
  Badge,
  Btn,
  Empty,
  Field,
  MediaThumb,
  Note,
  Panel,
  Progress,
  SelectField,
  Toggle,
} from "../ui";

// Creators are live from signup. The only state that matters in practice is `rejected`,
// which means an admin has suspended them — and only an admin can undo it.
const VERIFICATION_COPY: Record<string, { tone: "teal" | "amber" | "alert" | "dim"; text: string }> =
  {
    approved: {
      tone: "teal",
      text: "Live. You are discoverable and reachable — no approval step stands in the way.",
    },
    rejected: {
      tone: "alert",
      text: "Suspended by an admin. You are hidden from discovery and cannot take calls or chats. Re-uploading a voice sample will not lift it — only an admin can.",
    },
    unverified: {
      tone: "amber",
      text: "Not yet live. A voice sample is optional today but worth adding.",
    },
    pending: {
      tone: "amber",
      text: "Awaiting review.",
    },
  };

export function ProfilePanel({ onRefreshUser }: { onRefreshUser: () => void }) {
  const [profile, setProfile] = useState<OwnProfile | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [sampleUrl, setSampleUrl] = useState<string | null>(null);
  const [upload, setUpload] = useState<{ kind: MediaKind; ratio: number } | null>(null);

  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [gender, setGender] = useState("");
  const [dob, setDob] = useState("");
  const [languages, setLanguages] = useState("");
  const [categories, setCategories] = useState("");

  const [audio, setAudio] = useState("");
  const [video, setVideo] = useState("");
  const [chat, setChat] = useState("");
  const [weekly, setWeekly] = useState("");

  const photoRef = useRef<HTMLInputElement>(null);
  const sampleRef = useRef<HTMLInputElement>(null);

  const hydrate = useCallback((p: OwnProfile) => {
    setProfile(p);
    setDisplayName(p.displayName ?? "");
    setBio(p.bio ?? "");
    setGender(p.gender ?? "");
    setDob(p.dateOfBirth ? p.dateOfBirth.slice(0, 10) : "");
    setLanguages(p.languages.join(", "));
    setCategories(p.categories.join(", "));
    setAudio(String(p.pricing.audioPerMinute));
    setVideo(String(p.pricing.videoPerMinute));
    setChat(String(p.pricing.chatPerMinute));
    setWeekly(String(p.pricing.subscriptionWeekly));
  }, []);

  const load = useCallback(async () => {
    const res = await api.myProfile();
    if (!res.ok || !res.data) return setError(res.error ?? "could not load profile");
    hydrate(res.data);
    setError(null);

    // A creator can always see their OWN media, even after a takedown hides it from
    // everyone else — which is why the badge below says "hidden" rather than the photo
    // simply vanishing from their own editor.
    if (res.data.profilePhotoId) {
      const v = await api.viewUrl(res.data.profilePhotoId);
      setPhotoUrl(v.data?.url ?? null);
    } else setPhotoUrl(null);
    if (res.data.verification.voiceSampleId) {
      const v = await api.viewUrl(res.data.verification.voiceSampleId);
      setSampleUrl(v.data?.url ?? null);
    } else setSampleUrl(null);
  }, [hydrate]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const apply = async (fn: () => Promise<{ ok: boolean; data?: OwnProfile; error?: string }>) => {
    setNote(null);
    setError(null);
    const res = await fn();
    if (!res.ok || !res.data) return setError(res.error ?? "failed");
    hydrate(res.data);
    setNote("saved");
    onRefreshUser();
  };

  const saveIdentity = () =>
    apply(() =>
      api.updateProfile({
        displayName: displayName.trim() || undefined,
        bio,
        ...(gender ? { gender } : {}),
        ...(dob ? { dateOfBirth: new Date(dob).toISOString() } : {}),
        languages: languages
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        categories: categories
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    );

  const savePricing = () => {
    // Prices are whole credits. A fractional rate would not fail on save — it would fail at
    // every billing tick — so the console rejects it before the API has to.
    const nums = { audio, video, chat, weekly };
    for (const [k, v] of Object.entries(nums)) {
      if (v !== "" && !Number.isInteger(Number(v))) {
        return setError(`${k} must be a whole number of credits`);
      }
    }
    return apply(() =>
      api.updatePricing({
        audioPerMinute: Number(audio),
        videoPerMinute: Number(video),
        chatPerMinute: Number(chat),
        subscriptionWeekly: Number(weekly),
      }),
    );
  };

  const setAccess = (feature: "audio" | "video" | "chat", mode: AccessMode) =>
    apply(() => api.updateAccess({ [feature]: mode }));

  const pick = async (file: File, kind: MediaKind) => {
    setUpload({ kind, ratio: 0 });
    setError(null);
    const res = await uploadMedia(file, kind, (p) => setUpload({ kind, ratio: p.ratio }));
    setUpload(null);
    if ("error" in res) return setError(res.error);

    if (kind === "profile_photo") {
      await apply(() => api.updateProfile({ profilePhotoId: res.mediaId }));
      const v = await api.viewUrl(res.mediaId);
      setPhotoUrl(v.data?.url ?? null);
    } else {
      await apply(() => api.submitVerification(res.mediaId));
      const v = await api.viewUrl(res.mediaId);
      setSampleUrl(v.data?.url ?? null);
    }
  };

  if (!profile) {
    return (
      <Panel title="Creator profile">
        {error ? <Note tone="alert">{error}</Note> : <Empty>Loading…</Empty>}
      </Panel>
    );
  }

  const state = profile.verification.state;
  const copy = VERIFICATION_COPY[state];

  return (
    <div className="space-y-4">
      <Panel
        title="Verification"
        right={<Badge tone={copy.tone}>{state}</Badge>}
      >
        <Note tone={copy.tone}>{copy.text}</Note>
        {profile.verification.rejectionReason && (
          <Note tone="alert">reason: {profile.verification.rejectionReason}</Note>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            ref={sampleRef}
            type="file"
            accept={acceptFor("voice_sample")}
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) pick(f, "voice_sample");
              e.target.value = "";
            }}
          />
          <Btn tone="teal" onClick={() => sampleRef.current?.click()}>
            {profile.verification.voiceSampleId ? "Replace voice sample" : "Upload voice sample"}
          </Btn>
          {sampleUrl && <MediaThumb url={sampleUrl} mimeType="audio/mpeg" className="flex-1" />}
        </div>
        <Note tone="dim">
          Replacing your sample is safe — it records the new file and does not change whether
          you are live.
        </Note>
        {upload?.kind === "voice_sample" && (
          <div className="mt-2">
            <Progress ratio={upload.ratio} label="uploading" />
          </div>
        )}
      </Panel>

      <Panel title="Identity">
        <div className="flex items-start gap-4">
          <div className="shrink-0 text-center">
            <MediaThumb url={photoUrl} className="h-20 w-20" label="no photo" />
            <input
              ref={photoRef}
              type="file"
              accept={acceptFor("profile_photo")}
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) pick(f, "profile_photo");
                e.target.value = "";
              }}
            />
            <button
              onClick={() => photoRef.current?.click()}
              className="data mt-1 text-[11px] text-dim hover:text-ink"
            >
              change
            </button>
            {profile.profilePhotoId && state === "rejected" && (
              <div className="mt-1">
                <Badge tone="alert">hidden</Badge>
              </div>
            )}
          </div>
          <div className="grid flex-1 gap-2 sm:grid-cols-2">
            <Field
              label="Display name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
            <SelectField
              label="Gender"
              value={gender}
              onChange={(e) => setGender(e.target.value)}
            >
              <option value="">—</option>
              <option value="female">female</option>
              <option value="male">male</option>
              <option value="other">other</option>
            </SelectField>
            <Field
              label="Date of birth (18+)"
              type="date"
              value={dob}
              onChange={(e) => setDob(e.target.value)}
            />
            <Field
              label="Languages (comma separated)"
              value={languages}
              onChange={(e) => setLanguages(e.target.value)}
            />
            <Field
              label="Categories (comma separated)"
              value={categories}
              onChange={(e) => setCategories(e.target.value)}
            />
            <Field
              label={`Bio (${bio.length}/500)`}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
            />
          </div>
        </div>
        {upload?.kind === "profile_photo" && (
          <div className="mt-2">
            <Progress ratio={upload.ratio} label="uploading" />
          </div>
        )}
        <Btn tone="teal" className="mt-3" onClick={saveIdentity}>
          Save identity
        </Btn>
      </Panel>

      <Panel title="Pricing · whole credits">
        <div className="grid gap-2 sm:grid-cols-4">
          <Field label="Audio /min" inputMode="numeric" value={audio} onChange={(e) => setAudio(e.target.value)} />
          <Field label="Video /min" inputMode="numeric" value={video} onChange={(e) => setVideo(e.target.value)} />
          <Field label="Chat /min" inputMode="numeric" value={chat} onChange={(e) => setChat(e.target.value)} />
          <Field label="Sub /week" inputMode="numeric" value={weekly} onChange={(e) => setWeekly(e.target.value)} />
        </div>
        <Note tone="dim">
          0 means free — a free chat runs with no billed session at all. A price change never
          affects a call, chat, subscription or unlock that already started.
        </Note>
        <Btn tone="teal" className="mt-3" onClick={savePricing}>
          Save pricing
        </Btn>
      </Panel>

      <Panel title="Access rules">
        <div className="grid gap-2 sm:grid-cols-3">
          {(["audio", "video", "chat"] as const).map((f) => (
            <SelectField
              key={f}
              label={f}
              value={profile.access[f]}
              onChange={(e) => setAccess(f, e.target.value as AccessMode)}
            >
              <option value="open">open</option>
              <option value="subscribers_only">subscribers only</option>
            </SelectField>
          ))}
        </div>
      </Panel>

      <Panel title="Availability">
        <div className="grid gap-2 sm:grid-cols-2">
          <Toggle
            label="Accepting calls"
            hint="separate from being online"
            checked={profile.availability.acceptingCalls}
            onChange={(v) => apply(() => api.updateAvailability({ acceptingCalls: v }))}
          />
          <Toggle
            label="Accepting chats"
            checked={profile.availability.acceptingChats}
            onChange={(v) => apply(() => api.updateAvailability({ acceptingChats: v }))}
          />
        </div>
      </Panel>

      <SubscribersPanel />

      {note && <Note tone="teal">{note}</Note>}
      {error && <Note tone="alert">{error}</Note>}
    </div>
  );
}

function SubscribersPanel() {
  const [subs, setSubs] = useState<Subscriber[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api.subscribers({ limit: 20 }).then((res) => {
      setSubs(res.data?.subscribers ?? []);
      setLoaded(true);
    });
  }, []);

  return (
    <Panel title={`Subscribers · ${subs.length}`}>
      {!loaded ? (
        <Empty>Loading…</Empty>
      ) : subs.length === 0 ? (
        <Empty>Nobody yet.</Empty>
      ) : (
        <ul className="divide-y divide-line">
          {subs.map((s) => (
            <li key={s.subscriptionId} className="flex justify-between py-2 text-sm">
              <span className="text-ink">{s.user.name ?? s.user.id}</span>
              <span className="data text-xs text-dim">
                {s.priceCredits} cr · until {new Date(s.expiresAt).toLocaleDateString()}
                {s.status === "cancelled" && " · cancelled"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
