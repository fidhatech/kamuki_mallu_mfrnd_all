import { listCalls, getCall } from "../services/callHistoryService.js";
import { rejectCall } from "../realtime/callHandlers.js";
import { getIo } from "../realtime/index.js";
import { AppError } from "../utils/AppError.js";

export const getCalls = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await listCalls(req.user.id, { cursor, limit }));
};

export const getCallDetail = async (req, res) => {
  res.status(200).json(await getCall(req.user.id, req.params.id));
};

export const postRejectCall = async (req, res) => {
  if (!(await rejectCall(getIo(), req.params.id, req.user.id))) {
    throw new AppError(404, "no ringing call with that id for you");
  }
  res.status(204).send();
};
