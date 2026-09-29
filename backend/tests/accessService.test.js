import { describe, it, expect, beforeAll, afterEach, afterAll } from "@jest/globals";
import { connectTestDb, clearTestDb, closeTestDb } from "./helpers/testDb.js";
import { canAccess } from "../src/services/accessService.js";
import ServiceProviderProfile from "../src/models/ServiceProviderProfile.js";
import Subscription from "../src/models/Subscription.js";
import Block from "../src/models/Block.js";
import { provisionUser } from "../src/services/authService.js";
import { applyTransaction } from "../src/services/walletService.js";

// The truth table for "can this user do this thing with this creator right now".
// Every REST and socket call site asks this one service instead of re-deriving the rules,
// so this file is the safety net for all of them.

let phoneSeq = 0;
const uniquePhone = () => `+9195${String(10000000 + (phoneSeq += 1)).slice(0, 8)}`;

const RATE = 10;

beforeAll(async () => {
  await connectTestDb();
  await ServiceProviderProfile.syncIndexes();
});

afterEach(async () => {
  await clearTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

const makeCreator = async ({
  verification = "approved",
  access = {},
  availability = {},
  pricing = {},
  timeSlots = [],
} = {}) => {
  const user = await provisionUser({
    phone: uniquePhone(),
    name: "Creator",
    role: "service_provider",
  });
  await ServiceProviderProfile.findOneAndUpdate(
    { userId: user._id },
    {
      "verification.state": verification,
      "access.audio": access.audio ?? "open",
      "access.video": access.video ?? "open",
      "access.chat": access.chat ?? "open",
      // Written the way updateAvailability writes them: per-type flags, with the legacy
      // `acceptingCalls` setting both when it's the only one given.
      "availability.acceptingAudioCalls": availability.acceptingAudioCalls ?? availability.acceptingCalls ?? true,
      "availability.acceptingVideoCalls": availability.acceptingVideoCalls ?? availability.acceptingCalls ?? true,
      "availability.acceptingCalls":
        (availability.acceptingAudioCalls ?? availability.acceptingCalls ?? true) ||
        (availability.acceptingVideoCalls ?? availability.acceptingCalls ?? true),
      "availability.acceptingChats": availability.acceptingChats ?? true,
      "pricing.audioPerMinute": pricing.audioPerMinute ?? RATE,
      "pricing.videoPerMinute": pricing.videoPerMinute ?? RATE,
      "pricing.chatPerMinute": pricing.chatPerMinute ?? RATE,
      "pricing.subscriptionWeekly": pricing.subscriptionWeekly ?? 100,
      "pricing.timeSlots": timeSlots,
    },
    { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }
  );
  return user;
};

const makeUser = async ({ balance = 0 } = {}) => {
  const user = await provisionUser({ phone: uniquePhone(), name: "User", role: "user" });
  if (balance > 0) await applyTransaction(user._id, "seed", balance, "test");
  return user;
};

const subscribe = (userId, creatorId, { expiresInDays = 7, status = "active" } = {}) =>
  Subscription.create({
    userId,
    creatorId,
    status,
    priceCredits: 100,
    startedAt: new Date(),
    expiresAt: new Date(Date.now() + expiresInDays * 86_400_000),
  });

const FEATURES = ["audio", "video", "chat"];

describe("canAccess — the full truth table", () => {
  // feature x open/subscribers_only x subscribed/not x blocked/not x balance sufficient/not.
  const combos = [];
  for (const feature of FEATURES) {
    for (const accessMode of ["open", "subscribers_only"]) {
      for (const subscribed of [true, false]) {
        for (const blocked of [true, false]) {
          for (const funded of [true, false]) {
            combos.push({ feature, accessMode, subscribed, blocked, funded });
          }
        }
      }
    }
  }

  it("covers all 48 combinations", () => {
    expect(combos).toHaveLength(48);
  });

  // Expected verdict, stated as the spec's precedence list. The individual precedence tests
  // below pin the ORDER independently, so a reordered implementation cannot pass both.
  const expected = ({ accessMode, subscribed, blocked, funded }) => {
    if (blocked) return "blocked";
    if (accessMode === "subscribers_only" && !subscribed) return "subscription_required";
    if (!funded) return "insufficient_balance";
    return null;
  };

  it.each(combos)(
    "$feature · $accessMode · subscribed=$subscribed · blocked=$blocked · funded=$funded",
    async ({ feature, accessMode, subscribed, blocked, funded }) => {
      const creator = await makeCreator({ access: { [feature]: accessMode } });
      const user = await makeUser({ balance: funded ? RATE : RATE - 1 });

      if (subscribed) await subscribe(user._id, creator._id);
      if (blocked) await Block.create({ blockerId: user._id, blockedId: creator._id });

      const verdict = await canAccess({
        userId: user._id,
        creatorId: creator._id,
        feature,
      });

      const reason = expected({ accessMode, subscribed, blocked, funded });
      expect(verdict.allowed).toBe(reason === null);
      expect(verdict.reason).toBe(reason);
    }
  );
});

describe("canAccess — verdict shape", () => {
  it("carries the rate and the active subscription when allowed", async () => {
    const creator = await makeCreator({ access: { chat: "subscribers_only" } });
    const user = await makeUser({ balance: 100 });
    await subscribe(user._id, creator._id);

    const verdict = await canAccess({ userId: user._id, creatorId: creator._id, feature: "chat" });

    expect(verdict).toMatchObject({ allowed: true, reason: null, requires: null, rate: RATE });
    expect(verdict.subscription).toMatchObject({ status: "active" });
    expect(verdict.subscription.expiresAt).toBeInstanceOf(Date);
  });

  it("tells the client to sell a subscription, not a top-up", async () => {
    const creator = await makeCreator({ access: { video: "subscribers_only" } });
    const user = await makeUser({ balance: 0 });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "video",
    });

    expect(verdict).toMatchObject({
      allowed: false,
      reason: "subscription_required",
      requires: "subscription",
      rate: RATE,
    });
    expect(verdict.subscription).toBeNull();
  });

  it("tells the client to sell credits when the wallet is short", async () => {
    const creator = await makeCreator();
    const user = await makeUser({ balance: 3 });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "audio",
    });

    expect(verdict).toMatchObject({
      allowed: false,
      reason: "insufficient_balance",
      requires: "credits",
      rate: RATE,
    });
  });

  it("returns no rate or requirement when the creator is simply unavailable", async () => {
    const creator = await makeCreator({ verification: "pending" });
    const user = await makeUser({ balance: 1000 });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "audio",
    });

    expect(verdict).toEqual({
      allowed: false,
      reason: "creator_unavailable",
      requires: null,
      rate: null,
      subscription: null,
    });
  });
});

describe("canAccess — verification gates everything", () => {
  it.each(["unverified", "pending", "rejected"])(
    "refuses a creator in state %s even when everything else is fine",
    async (state) => {
      const creator = await makeCreator({ verification: state });
      const user = await makeUser({ balance: 1000 });

      const verdict = await canAccess({
        userId: user._id,
        creatorId: creator._id,
        feature: "audio",
      });

      expect(verdict.allowed).toBe(false);
      expect(verdict.reason).toBe("creator_unavailable");
    }
  );

  it("allows an approved creator", async () => {
    const creator = await makeCreator({ verification: "approved" });
    const user = await makeUser({ balance: 1000 });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "audio",
    });
    expect(verdict.allowed).toBe(true);
  });

  it("404-equivalents a creator id that is not a creator at all", async () => {
    const notACreator = await makeUser({ balance: 1000 });
    const user = await makeUser({ balance: 1000 });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: notACreator._id,
      feature: "audio",
    });
    expect(verdict.reason).toBe("creator_unavailable");
  });
});

describe("canAccess — availability is the creator's own switch", () => {
  it("blocks audio and video when the creator stops accepting calls", async () => {
    const creator = await makeCreator({ availability: { acceptingCalls: false } });
    const user = await makeUser({ balance: 1000 });

    for (const feature of ["audio", "video"]) {
      const verdict = await canAccess({ userId: user._id, creatorId: creator._id, feature });
      expect(verdict.reason).toBe("creator_unavailable");
    }

    // Chat is a separate switch and stays open.
    const chat = await canAccess({ userId: user._id, creatorId: creator._id, feature: "chat" });
    expect(chat.allowed).toBe(true);
  });

  it("lets a creator take voice calls with video off, and the other way round", async () => {
    const user = await makeUser({ balance: 1000 });

    const voiceOnly = await makeCreator({ availability: { acceptingVideoCalls: false } });
    expect((await canAccess({ userId: user._id, creatorId: voiceOnly._id, feature: "audio" })).allowed).toBe(true);
    expect((await canAccess({ userId: user._id, creatorId: voiceOnly._id, feature: "video" })).reason).toBe(
      "creator_unavailable"
    );

    const videoOnly = await makeCreator({ availability: { acceptingAudioCalls: false } });
    expect((await canAccess({ userId: user._id, creatorId: videoOnly._id, feature: "video" })).allowed).toBe(true);
    expect((await canAccess({ userId: user._id, creatorId: videoOnly._id, feature: "audio" })).reason).toBe(
      "creator_unavailable"
    );
  });

  // A profile saved before the split and not yet migrated: only the combined flag exists.
  it("falls back to the combined flag on a profile that predates the split", async () => {
    const creator = await makeCreator();
    await ServiceProviderProfile.collection.updateOne(
      { userId: creator._id },
      { $set: { "availability.acceptingCalls": false }, $unset: { "availability.acceptingAudioCalls": "", "availability.acceptingVideoCalls": "" } }
    );
    const user = await makeUser({ balance: 1000 });
    for (const feature of ["audio", "video"]) {
      expect((await canAccess({ userId: user._id, creatorId: creator._id, feature })).reason).toBe("creator_unavailable");
    }
  });

  it("blocks chat when the creator stops accepting chats, leaving calls alone", async () => {
    const creator = await makeCreator({ availability: { acceptingChats: false } });
    const user = await makeUser({ balance: 1000 });

    expect(
      (await canAccess({ userId: user._id, creatorId: creator._id, feature: "chat" })).reason
    ).toBe("creator_unavailable");
    expect(
      (await canAccess({ userId: user._id, creatorId: creator._id, feature: "audio" })).allowed
    ).toBe(true);
  });
});

describe("canAccess — blocking cuts both ways", () => {
  it("refuses when the user blocked the creator", async () => {
    const creator = await makeCreator();
    const user = await makeUser({ balance: 1000 });
    await Block.create({ blockerId: user._id, blockedId: creator._id });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "chat",
    });
    expect(verdict.reason).toBe("blocked");
  });

  it("refuses when the creator blocked the user", async () => {
    const creator = await makeCreator();
    const user = await makeUser({ balance: 1000 });
    await Block.create({ blockerId: creator._id, blockedId: user._id });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "chat",
    });
    expect(verdict.reason).toBe("blocked");
  });

  it("is unaffected by a block between unrelated parties", async () => {
    const creator = await makeCreator();
    const user = await makeUser({ balance: 1000 });
    const stranger = await makeUser();
    await Block.create({ blockerId: stranger._id, blockedId: creator._id });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "chat",
    });
    expect(verdict.allowed).toBe(true);
  });
});

describe("canAccess — precedence, first failure wins", () => {
  it("says blocked, not insufficient_balance — a blocked user must never be sold credits", async () => {
    const creator = await makeCreator();
    const user = await makeUser({ balance: 0 });
    await Block.create({ blockerId: creator._id, blockedId: user._id });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "audio",
    });
    expect(verdict.reason).toBe("blocked");
  });

  it("says creator_unavailable, not blocked, for an unapproved creator", async () => {
    const creator = await makeCreator({ verification: "rejected" });
    const user = await makeUser({ balance: 0 });
    await Block.create({ blockerId: user._id, blockedId: creator._id });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "audio",
    });
    expect(verdict.reason).toBe("creator_unavailable");
  });

  it("says blocked, not creator_unavailable, when the creator merely stopped accepting", async () => {
    const creator = await makeCreator({ availability: { acceptingCalls: false } });
    const user = await makeUser({ balance: 1000 });
    await Block.create({ blockerId: user._id, blockedId: creator._id });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "audio",
    });
    expect(verdict.reason).toBe("blocked");
  });

  it("says subscription_required, not insufficient_balance", async () => {
    const creator = await makeCreator({ access: { chat: "subscribers_only" } });
    const user = await makeUser({ balance: 0 });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "chat",
    });
    expect(verdict.reason).toBe("subscription_required");
  });
});

describe("canAccess — subscription validity", () => {
  it("ignores a lapsed subscription without waiting for a sweeper to relabel it", async () => {
    const creator = await makeCreator({ access: { chat: "subscribers_only" } });
    const user = await makeUser({ balance: 1000 });
    // Still status "active": the row expired at 3am and no cron has run.
    await Subscription.create({
      userId: user._id,
      creatorId: creator._id,
      status: "active",
      priceCredits: 100,
      startedAt: new Date(Date.now() - 14 * 86_400_000),
      expiresAt: new Date(Date.now() - 86_400_000),
    });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "chat",
    });
    expect(verdict.reason).toBe("subscription_required");
  });

  it("honours a cancelled subscription until its paid period ends", async () => {
    const creator = await makeCreator({ access: { chat: "subscribers_only" } });
    const user = await makeUser({ balance: 1000 });
    await Subscription.create({
      userId: user._id,
      creatorId: creator._id,
      status: "cancelled",
      priceCredits: 100,
      startedAt: new Date(Date.now() - 86_400_000),
      expiresAt: new Date(Date.now() + 3 * 86_400_000),
      cancelledAt: new Date(),
    });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "chat",
    });
    expect(verdict.allowed).toBe(true);
  });

  it("ignores a subscription to a different creator", async () => {
    const creator = await makeCreator({ access: { chat: "subscribers_only" } });
    const other = await makeCreator();
    const user = await makeUser({ balance: 1000 });
    await subscribe(user._id, other._id);

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "chat",
    });
    expect(verdict.reason).toBe("subscription_required");
  });

  it("rejects a subscription whose status is expired even if the date says otherwise", async () => {
    const creator = await makeCreator({ access: { chat: "subscribers_only" } });
    const user = await makeUser({ balance: 1000 });
    await subscribe(user._id, creator._id, { status: "expired" });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "chat",
    });
    expect(verdict.reason).toBe("subscription_required");
  });
});

describe("canAccess — free features need no balance", () => {
  it("allows a free chat with an empty wallet", async () => {
    const creator = await makeCreator({ pricing: { chatPerMinute: 0 } });
    const user = await makeUser({ balance: 0 });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "chat",
    });
    expect(verdict).toMatchObject({ allowed: true, rate: 0 });
  });

  it("still requires a subscription for a free feature the creator gated", async () => {
    const creator = await makeCreator({
      pricing: { chatPerMinute: 0 },
      access: { chat: "subscribers_only" },
    });
    const user = await makeUser({ balance: 0 });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "chat",
    });
    expect(verdict.reason).toBe("subscription_required");
  });

  it("treats a wallet with exactly one minute of credit as sufficient", async () => {
    const creator = await makeCreator();
    const user = await makeUser({ balance: RATE });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "audio",
    });
    expect(verdict.allowed).toBe(true);
  });

  it("treats a user with no wallet at all as unfunded", async () => {
    const creator = await makeCreator();
    const user = await makeUser();

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "audio",
    });
    expect(verdict.reason).toBe("insufficient_balance");
  });
});

describe("canAccess — the content feature", () => {
  it("is about reaching the creator's content at all, so it ignores rates and availability", async () => {
    const creator = await makeCreator({
      availability: { acceptingCalls: false, acceptingChats: false },
    });
    const user = await makeUser({ balance: 0 });

    const verdict = await canAccess({
      userId: user._id,
      creatorId: creator._id,
      feature: "content",
    });
    expect(verdict).toMatchObject({ allowed: true, rate: null });
  });

  it("still respects blocking and verification", async () => {
    const blockedCreator = await makeCreator();
    const user = await makeUser({ balance: 0 });
    await Block.create({ blockerId: blockedCreator._id, blockedId: user._id });

    expect(
      (await canAccess({ userId: user._id, creatorId: blockedCreator._id, feature: "content" }))
        .reason
    ).toBe("blocked");

    const unapproved = await makeCreator({ verification: "pending" });
    expect(
      (await canAccess({ userId: user._id, creatorId: unapproved._id, feature: "content" })).reason
    ).toBe("creator_unavailable");
  });
});

describe("canAccess — input validation", () => {
  it("rejects an unknown feature", async () => {
    const creator = await makeCreator();
    const user = await makeUser({ balance: 100 });

    await expect(
      canAccess({ userId: user._id, creatorId: creator._id, feature: "telepathy" })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects a malformed creator id rather than throwing a cast error", async () => {
    const user = await makeUser({ balance: 100 });
    await expect(
      canAccess({ userId: user._id, creatorId: "nope", feature: "audio" })
    ).rejects.toMatchObject({ status: 400 });
  });

  it("refuses a creator calling themselves", async () => {
    const creator = await makeCreator();
    await expect(
      canAccess({ userId: creator._id, creatorId: creator._id, feature: "audio" })
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("canAccess — time-slot pricing", () => {
  // Built off the real current time rather than a mocked clock — mongodb-memory-server's
  // driver relies on real timers internally, and jest.useFakeTimers() hangs every DB call.
  // A 2-minute window around "now" gives ample slack for a millisecond-scale DB round trip.
  const currentMinuteOfDay = () => {
    const now = new Date();
    return now.getUTCHours() * 60 + now.getUTCMinutes();
  };

  it("uses the slot rate during a window that covers the current time", async () => {
    const minuteOfDay = currentMinuteOfDay();
    const creator = await makeCreator({
      pricing: { videoPerMinute: 10 },
      timeSlots: [
        { startMinute: minuteOfDay, endMinute: Math.min(minuteOfDay + 2, 1440), videoPerMinute: 25 },
      ],
    });
    const user = await makeUser({ balance: 100 });

    const verdict = await canAccess({ userId: user._id, creatorId: creator._id, feature: "video" });
    expect(verdict.rate).toBe(25);
  });

  it("falls back to the base rate when no slot covers the current time", async () => {
    const minuteOfDay = currentMinuteOfDay();
    // Place the slot in whichever half of the day does NOT contain "now".
    const [startMinute, endMinute] = minuteOfDay < 720 ? [720, 1440] : [0, 720];
    const creator = await makeCreator({
      pricing: { videoPerMinute: 10 },
      timeSlots: [{ startMinute, endMinute, videoPerMinute: 25 }],
    });
    const user = await makeUser({ balance: 100 });

    const verdict = await canAccess({ userId: user._id, creatorId: creator._id, feature: "video" });
    expect(verdict.rate).toBe(10);
  });
});
