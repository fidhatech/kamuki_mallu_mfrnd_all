/**
 * Per-call-type availability, read safely. A profile saved before audio and video were split
 * carries only `acceptingCalls`; until the startup migration has filled the new fields (and for
 * any lean read that skips schema defaults), each type falls back to that combined flag.
 */
export const acceptsAudioCalls = (availability) =>
  availability?.acceptingAudioCalls ?? availability?.acceptingCalls ?? false;

export const acceptsVideoCalls = (availability) =>
  availability?.acceptingVideoCalls ?? availability?.acceptingCalls ?? false;

/** The availability block every API response carries — both the split flags and the legacy one. */
export const serializeAvailability = (availability) => {
  const audio = acceptsAudioCalls(availability);
  const video = acceptsVideoCalls(availability);
  return {
    acceptingCalls: audio || video,
    acceptingAudioCalls: audio,
    acceptingVideoCalls: video,
    acceptingChats: availability?.acceptingChats ?? false,
  };
};

/** Is the creator taking anything at all — a call of either type, or chat? */
export const acceptsAnything = (availability) =>
  acceptsAudioCalls(availability) || acceptsVideoCalls(availability) || Boolean(availability?.acceptingChats);
