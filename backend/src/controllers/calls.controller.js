import { listCalls, getCall } from "../services/callHistoryService.js";

export const getCalls = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await listCalls(req.user.id, { cursor, limit }));
};

export const getCallDetail = async (req, res) => {
  res.status(200).json(await getCall(req.user.id, req.params.id));
};
