import {
  subscribe,
  listSubscriptions,
  getSubscription,
  cancelSubscription,
  renewSubscription,
} from "../services/subscriptionService.js";

export const postSubscription = async (req, res) => {
  res.status(201).json(await subscribe(req.user.id, req.body));
};

export const getSubscriptions = async (req, res) => {
  const { cursor, limit, status } = req.query;
  res.status(200).json(await listSubscriptions(req.user.id, { cursor, limit, status }));
};

export const getOneSubscription = async (req, res) => {
  res.status(200).json(await getSubscription(req.user.id, req.params.id));
};

export const postCancel = async (req, res) => {
  res.status(200).json(await cancelSubscription(req.user.id, req.params.id));
};

export const postRenew = async (req, res) => {
  res.status(200).json(await renewSubscription(req.user.id, req.params.id));
};
