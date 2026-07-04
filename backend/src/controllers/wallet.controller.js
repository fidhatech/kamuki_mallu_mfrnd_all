import { getWalletSnapshot } from "../services/walletService.js";

export const getWallet = async (req, res) => {
  const snapshot = await getWalletSnapshot(req.user.id);
  res.status(200).json(snapshot);
};
