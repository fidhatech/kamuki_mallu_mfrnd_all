import {
  openThread,
  listThreads,
  listMessages,
  markThreadRead,
  getSession,
} from "../services/chatService.js";
import { sendMessage, ChatSendError } from "../realtime/chatHandlers.js";
import { getIo } from "../realtime/index.js";
import { AppError } from "../utils/AppError.js";

// Socket refusal codes → HTTP. Access reasons are all "not allowed right now" (403) except the
// wallet, which is the one a client acts on differently.
const SEND_STATUS = {
  invalid_payload: 400,
  insufficient_balance: 402,
  session_inactive: 409,
};

export const postThread = async (req, res) => {
  res.status(200).json(await openThread(req.user.id, req.body));
};

export const getThreads = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await listThreads(req.user.id, { cursor, limit }));
};

export const getThreadMessages = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await listMessages(req.user.id, req.params.id, { cursor, limit }));
};

export const postThreadRead = async (req, res) => {
  res.status(200).json(await markThreadRead(req.user.id, req.params.id, req.body));
};

export const getChatSession = async (req, res) => {
  res.status(200).json(await getSession(req.user.id, req.params.id));
};

export const postThreadMessage = async (req, res) => {
  try {
    const { message, duplicate } = await sendMessage(getIo(), req.user.id, {
      ...req.body,
      threadId: req.params.id,
    });
    res.status(duplicate ? 200 : 201).json({
      messageId: message._id.toString(),
      clientMessageId: req.body?.clientMessageId ?? null,
      createdAt: message.createdAt,
      duplicate,
    });
  } catch (err) {
    if (err instanceof ChatSendError) {
      throw new AppError(SEND_STATUS[err.code] ?? 403, err.message);
    }
    throw err;
  }
};
