import {
  openThread,
  listThreads,
  listMessages,
  markThreadRead,
  getSession,
} from "../services/chatService.js";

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
