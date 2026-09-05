import { getWalletSnapshot } from "../services/walletService.js";
import {
  listPackages,
  createOrder,
  handleWebhook,
  listOrders,
} from "../services/topupService.js";

export const getWallet = async (req, res) => {
  const snapshot = await getWalletSnapshot(req.user.id);
  res.status(200).json(snapshot);
};

export const getTopupPackages = async (req, res) => {
  res.status(200).json(listPackages());
};

export const postTopupOrder = async (req, res) => {
  res.status(201).json(await createOrder(req.user.id, req.body));
};

export const getTopupOrders = async (req, res) => {
  const { cursor, limit } = req.query;
  res.status(200).json(await listOrders(req.user.id, { cursor, limit }));
};

// Unauthenticated: the caller is the payment provider, not the user. Authenticity is the
// provider adapter's job (signature verification), which is exactly why parseWebhook lives
// there and not here.
export const postTopupWebhook = async (req, res) => {
  const { credited, order } = await handleWebhook(req.body);
  res.status(200).json({ credited, order });
};
