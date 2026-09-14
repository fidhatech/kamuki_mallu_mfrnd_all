import { generateTurnCredentials } from "../services/turnService.js";

export const getTurnCredentials = (req, res) => {
  const credentials = generateTurnCredentials(req.user.id);
  res.status(200).json(credentials);
};
