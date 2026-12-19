import { smsChannel } from "./smsChannel.js";
import { whatsappChannel } from "./whatsappChannel.js";
import { AppError } from "../../../utils/AppError.js";

// Adding a channel: import it and add it here. otpService never touches this list directly
// beyond getChannel/availableChannels, and never branches on a channel's name.
const REGISTRY = [smsChannel, whatsappChannel];

export const DEFAULT_CHANNEL = "sms";

export const availableChannels = () =>
  REGISTRY.filter((c) => c.isEnabled()).map((c) => ({ name: c.name, label: c.label }));

export const getChannel = (name = DEFAULT_CHANNEL) => {
  const channel = REGISTRY.find((c) => c.name === name);
  if (!channel) {
    throw new AppError(400, `unknown channel '${name}'`);
  }
  if (!channel.isEnabled()) {
    throw new AppError(400, `channel '${name}' is not currently available`);
  }
  return channel;
};
