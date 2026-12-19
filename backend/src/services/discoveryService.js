import mongoose from "mongoose";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import User from "../models/User.js";
import Block from "../models/Block.js";
import { isOnline, getOnlineUserIds } from "../realtime/presence.js";
import { isUserBusy } from "../realtime/callRegistry.js";
import { canAccess } from "./accessService.js";
import { listCreatorContent } from "./contentService.js";
import { getViewUrl } from "./storageService.js";
import { ageFrom } from "./providerProfileService.js";
import { blocksOf, periodDaysOf } from "./platformPricingService.js";
import { AppError } from "../utils/AppError.js";
import { paginate, parseLimit } from "../utils/cursor.js";
import { acceptsAnything, serializeAvailability } from "../utils/availability.js";
import { canWake, wakeableUserIds } from "./pushService.js";
import { requireObjectId } from "../utils/objectId.js";

// Sorts are keyset-paginated, so each one needs a stable field ON the document.
//
// Discovery lists only creators who are online right now, whatever the sort — "online" being
// a live socket, OR a switch on and a phone a push can wake (the app backgrounded, swiped
// away or killed still rings; missedCallService switches off whoever stops answering) — so `online`
// survives purely so older app builds that send `sort=online` keep working. Presence lives
// in this process's memory, not in Mongo, so it is a filter here and never a pagination key.
const SORTS = {
  popular: { field: "stats.subscriberCount", direction: -1 },
  new: { field: "_id", direction: -1 },
  price: { field: "pricing.audioPerMinute", direction: 1 },
  online: { field: "stats.subscriberCount", direction: -1 },
};

// A creator is discoverable only while at least one of audio, video or chat is switched on;
// with all three off they vanish, even while connected. Mirrors utils/availability.js,
// including the fallback to the legacy `acceptingCalls` for a profile saved before the
// audio/video split.
const ACCEPTING_SOMETHING = [
  { "availability.acceptingChats": true },
  { "availability.acceptingAudioCalls": true },
  { "availability.acceptingVideoCalls": true },
  { "availability.acceptingAudioCalls": { $exists: false }, "availability.acceptingCalls": true },
  { "availability.acceptingVideoCalls": { $exists: false }, "availability.acceptingCalls": true },
];

const PREVIEW_CONTENT_LIMIT = 6;

const photoUrl = async (mediaId, viewerId) => {
  if (!mediaId) return null;
  try {
    // Deliberately no entitlement bypass: storageService serves a profile or cover photo to
    // a stranger only once a moderator has approved it.
    const { url } = await getViewUrl(mediaId, { viewerId });
    return url;
  } catch {
    // Unapproved, expired, or missing — the profile still renders, just without a photo.
    return null;
  }
};

/** Creators never see what users pay — not even another creator's price, which is the
 * platform's price for most of them. They get the card without prices. */
const forViewer = (card, viewerRole) => {
  if (viewerRole !== "service_provider") return card;
  const { pricing: _pricing, ...rest } = card;
  if (rest.access && typeof rest.access.audio === "object") {
    rest.access = Object.fromEntries(
      Object.entries(rest.access).map(([k, v]) => [k, { ...v, rate: null }])
    );
  }
  return rest;
};

/** Online for a caller: a live socket, or taking something with a phone a push can ring. */
const isReachable = async (profile) =>
  isOnline(profile.userId) || (acceptsAnything(profile.availability) && (await canWake(profile.userId)));

const serializeCard = async (profile, user, viewerId, online) => ({
  id: profile.userId.toString(),
  name: user?.name ?? null,
  displayName: profile.displayName ?? user?.name ?? null,
  bio: profile.bio ?? null,
  gender: profile.gender ?? null,
  age: ageFrom(profile.dateOfBirth),
  languages: profile.languages ?? [],
  categories: profile.categories ?? [],
  online,
  // On a call (or being rung) right now: the app shows "In another call" and holds the call
  // button rather than letting the user tap it and be told so.
  busy: isUserBusy(profile.userId),
  profilePhotoUrl: await photoUrl(profile.profilePhotoId, viewerId),
  pricing: {
    audioPerMinute: profile.pricing.audioPerMinute ?? null,
    videoPerMinute: profile.pricing.videoPerMinute ?? null,
    chatPerMinute: profile.pricing.chatPerMinute ?? null,
    subscriptionWeekly: profile.pricing.subscriptionWeekly ?? null,
  },
  // Seconds each timed price buys ("5 coins / 10 sec"); a minute unless an admin set otherwise.
  billingBlockSeconds: blocksOf(profile),
  // Days one subscription payment buys ("49 coins / week", "/ 30 days").
  subscriptionPeriodDays: periodDaysOf(profile),
  access: {
    audio: profile.access.audio,
    video: profile.access.video,
    chat: profile.access.chat,
  },
  availability: serializeAvailability(profile.availability),
  stats: {
    subscriberCount: profile.stats.subscriberCount,
    contentCount: profile.stats.contentCount,
  },
});

/** Everyone this viewer has blocked, plus everyone who has blocked them. */
const blockedIds = async (viewerId) => {
  const blocks = await Block.find({
    $or: [{ blockerId: viewerId }, { blockedId: viewerId }],
  });
  return blocks.map((b) =>
    b.blockerId.toString() === String(viewerId) ? b.blockedId : b.blockerId
  );
};

// A cursor into the busy phase is prefixed; a bare cursor (and every cursor an older build
// holds) is the free phase. "busy." alone means the busy phase from its first row.
const BUSY_PHASE = "busy.";

const pageFreeThenBusy = async (filter, { freeIds, busyIds, cursor, limit, sort }) => {
  const opts = { sortField: sort.field, direction: sort.direction };
  const phaseFilter = (ids) => ({ ...filter, userId: { ...filter.userId, $in: ids } });
  const pageBusy = (busyCursor, busyLimit) =>
    paginate(ServiceProviderProfile, phaseFilter(busyIds), {
      ...opts,
      cursor: busyCursor || undefined,
      limit: busyLimit,
    });

  if (typeof cursor === "string" && cursor.startsWith(BUSY_PHASE)) {
    const page = await pageBusy(cursor.slice(BUSY_PHASE.length), limit);
    return { rows: page.rows, nextCursor: page.nextCursor && BUSY_PHASE + page.nextCursor };
  }

  const free = await paginate(ServiceProviderProfile, phaseFilter(freeIds), { ...opts, cursor, limit });
  if (free.nextCursor) return free;

  const remaining = limit - free.rows.length;
  if (remaining === 0) {
    const anyBusy = await ServiceProviderProfile.exists(phaseFilter(busyIds));
    return { rows: free.rows, nextCursor: anyBusy ? BUSY_PHASE : null };
  }
  const busy = await pageBusy(null, remaining);
  return {
    rows: [...free.rows, ...busy.rows],
    nextCursor: busy.nextCursor && BUSY_PHASE + busy.nextCursor,
  };
};

export const listCreators = async (viewerId, query = {}, viewerRole = "user") => {
  const limit = parseLimit(query.limit);
  const sortKey = query.sort ?? "popular";
  // Sorting or filtering by price would let a creator work out what users pay.
  if (viewerRole === "service_provider" && (sortKey === "price" || query.maxAudioRate !== undefined)) {
    throw new AppError(400, "price sort and filters are not available to creators");
  }
  const sort = SORTS[sortKey];
  if (!sort) {
    throw new AppError(400, `sort must be one of: ${Object.keys(SORTS).join(", ")}`);
  }

  // Only approved creators are discoverable — this is what stops a fresh signup appearing
  // on the home screen and taking paid calls.
  const filter = { "verification.state": "approved" };

  const excluded = await blockedIds(viewerId);
  // The viewer is never their own search result either.
  excluded.push(new mongoose.Types.ObjectId(String(viewerId)));
  filter.userId = { $nin: excluded };

  // Offline creators are never listed — `?online=true` is now simply always on. A creator
  // whose socket is gone still counts while a push can ring them; the accepting-something
  // filter below keeps that to creators with a switch on.
  const connected = getOnlineUserIds().filter((id) => mongoose.Types.ObjectId.isValid(id));
  const wakeable = await wakeableUserIds(
    await ServiceProviderProfile.distinct("userId", {
      "verification.state": "approved",
      $or: ACCEPTING_SOMETHING,
    })
  );
  const reachable = [...new Set([...connected, ...wakeable])];
  // Creators on another call are listed after everyone free to take one. Busy lives in
  // memory, like presence, so it cannot be a sort key: the list is paged in two phases,
  // free creators then busy ones, and the cursor says which phase it is in.
  const toIds = (ids) => ids.map((id) => new mongoose.Types.ObjectId(id));
  const freeIds = toIds(reachable.filter((id) => !isUserBusy(id)));
  const busyIds = toIds(reachable.filter((id) => isUserBusy(id)));
  // Under $and, not as a bare $or: the cursor's keyset filter is its own $or, spread over
  // this object, and would overwrite this one from page two on.
  filter.$and = [{ $or: ACCEPTING_SOMETHING }];

  if (query.language) filter.languages = String(query.language).trim().toLowerCase();
  if (query.category) filter.categories = String(query.category).trim().toLowerCase();

  if (query.maxAudioRate !== undefined) {
    const max = Number(query.maxAudioRate);
    if (!Number.isFinite(max) || max < 0) {
      throw new AppError(400, "maxAudioRate must be a non-negative number");
    }
    filter["pricing.audioPerMinute"] = { $lte: max };
  }

  // An unpriced audio rate has no place in a price-ordered list, and a null sort key would
  // break keyset pagination.
  if (sortKey === "price") {
    filter["pricing.audioPerMinute"] = { ...filter["pricing.audioPerMinute"], $ne: null };
  }

  if (query.hasContent === "true") filter["stats.contentCount"] = { $gt: 0 };

  const page = await pageFreeThenBusy(filter, { freeIds, busyIds, cursor: query.cursor, limit, sort });

  const users = await User.find({ _id: { $in: page.rows.map((p) => p.userId) } });
  const userById = new Map(users.map((u) => [u._id.toString(), u]));

  const creators = await Promise.all(
    page.rows.map((profile) =>
      serializeCard(profile, userById.get(profile.userId.toString()), viewerId, true)
    )
  );

  return { creators: creators.map((c) => forViewer(c, viewerRole)), nextCursor: page.nextCursor };
};

/**
 * One creator's public profile, carrying the viewer's access verdict for every feature so
 * the app can render "Call · 10/min", "Subscribe to chat" or "Top up" without a second
 * round trip per button.
 */
export const getCreatorProfile = async (creatorId, viewerId, viewerRole = "user") => {
  requireObjectId(creatorId, "creator id");

  const [creator, profile] = await Promise.all([
    User.findById(creatorId),
    ServiceProviderProfile.findOne({ userId: creatorId }),
  ]);

  if (!creator || creator.role !== "service_provider" || !profile) {
    throw new AppError(404, "creator not found");
  }

  const features = ["audio", "video", "chat", "content"];
  const verdicts = await Promise.all(
    features.map((feature) => canAccess({ userId: viewerId, creatorId, feature }))
  );
  const access = Object.fromEntries(features.map((feature, i) => [feature, verdicts[i]]));

  // Reachability first, and the reason is the status: a blocked viewer is told they are
  // blocked, everyone else simply cannot find an unapproved creator.
  if (!access.content.allowed) {
    throw new AppError(access.content.reason === "blocked" ? 403 : 404, access.content.reason);
  }

  const card = await serializeCard(profile, creator, viewerId, await isReachable(profile));
  const { content } = await listCreatorContent(creatorId, {
    viewerId,
    limit: PREVIEW_CONTENT_LIMIT,
  });

  return forViewer(
    {
      ...card,
      coverPhotoUrl: await photoUrl(profile.coverPhotoId, viewerId),
      subscription: access.content.subscription,
      access,
      content,
    },
    viewerRole
  );
};
