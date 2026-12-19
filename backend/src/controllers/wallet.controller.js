import { getWalletSnapshot } from "../services/walletService.js";
import {
  listPackages,
  createOrder,
  handleWebhook,
  listOrders,
  getTopupConfig,
  verifyOrder,
  syncOrder,
} from "../services/topupService.js";

export const getWallet = async (req, res) => {
  const snapshot = await getWalletSnapshot(req.user.id);
  res.status(200).json(snapshot);
};

export const getTopupPackages = async (req, res) => {
  res.status(200).json(await listPackages());
};

export const getTopupConfigHandler = async (req, res) => {
  res.status(200).json(await getTopupConfig());
};

export const postTopupOrder = async (req, res) => {
  res.status(201).json(await createOrder(req.user.id, req.body));
};

export const postTopupVerify = async (req, res) => {
  res.status(200).json(await verifyOrder(req.user.id, req.body));
};

export const postTopupSync = async (req, res) => {
  res.status(200).json(await syncOrder(req.user.id, req.params.id));
};

export const getTopupOrders = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await listOrders(req.user.id, { cursor, limit }));
};

// Unauthenticated: the caller is the payment provider, not the user. Authenticity is the
// provider adapter's job (signature verification), which is exactly why parseWebhook lives
// there and not here. rawBody is populated by app.js's express.json({ verify }) hook — needed
// intact (not the parsed-and-re-serialized body) for a provider to check its signature.
export const postTopupWebhook = async (req, res) => {
  const { credited, order } = await handleWebhook(req.body, {
    rawBody: req.rawBody,
    headers: req.headers,
  });
  res.status(200).json({ credited, order });
};
