import { AppError } from "./AppError.js";
import { isObjectId } from "./objectId.js";

// Cursor pagination everywhere, never offset. An offset page shifts under the reader the
// moment a row is inserted — which, in a feed and an inbox that are written to constantly,
// means duplicated and skipped rows on every scroll.
//
// The cursor is the sort key plus the document id, so it stays stable through ties.

// Sort fields are often nested ("stats.subscriberCount"). Bracket access with a dotted key
// returns undefined on a Mongoose document, which silently produced an unusable cursor.
const readPath = (doc, path) => {
  if (typeof doc.get === "function") return doc.get(path);
  return path.split(".").reduce((acc, key) => (acc == null ? acc : acc[key]), doc);
};

export const encodeCursor = (doc, sortField = "createdAt") => {
  const value = readPath(doc, sortField);
  const raw = JSON.stringify({
    v: value instanceof Date ? value.toISOString() : (value ?? null),
    i: doc._id.toString(),
  });
  return Buffer.from(raw, "utf8").toString("base64url");
};

export const decodeCursor = (cursor) => {
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(String(cursor), "base64url").toString("utf8"));
  } catch {
    throw new AppError(400, "cursor is not valid");
  }
  if (!parsed || typeof parsed !== "object" || !("v" in parsed) || !isObjectId(parsed.i)) {
    throw new AppError(400, "cursor is not valid");
  }
  return parsed;
};

/**
 * Build the `$or` keyset filter for a cursor. `direction: -1` pages newest-first.
 * Dates are revived as Dates so Mongo compares them as dates, not strings.
 */
export const cursorFilter = (cursor, { sortField = "createdAt", direction = -1 } = {}) => {
  if (!cursor) return {};

  const { v, i } = decodeCursor(cursor);
  const value = typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v) : v;
  const op = direction === -1 ? "$lt" : "$gt";

  return {
    $or: [{ [sortField]: { [op]: value } }, { [sortField]: value, _id: { [op]: i } }],
  };
};

export const parseLimit = (raw, { fallback = 20, max = 100 } = {}) => {
  if (raw === undefined || raw === "") return fallback;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > max) {
    throw new AppError(400, `limit must be an integer between 1 and ${max}`);
  }
  return limit;
};

/**
 * Run a keyset-paginated query. Fetches one extra row to decide whether there is a next
 * page without a second count query.
 */
export const paginate = async (
  model,
  filter,
  { cursor, limit = 20, sortField = "createdAt", direction = -1, select, populate } = {}
) => {
  let query = model
    .find({ ...filter, ...cursorFilter(cursor, { sortField, direction }) })
    .sort({ [sortField]: direction, _id: direction })
    .limit(limit + 1);

  if (select) query = query.select(select);
  if (populate) query = query.populate(populate);

  const rows = await query;
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  return {
    rows: page,
    nextCursor: hasMore && page.length ? encodeCursor(page[page.length - 1], sortField) : null,
  };
};
