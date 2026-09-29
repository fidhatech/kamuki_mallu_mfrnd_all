import { registerDevice, unregisterDevice } from "../services/pushService.js";

export const postDevice = async (req, res) => {
  res.status(200).json(await registerDevice(req.user.id, req.body ?? {}));
};

export const deleteDevice = async (req, res) => {
  await unregisterDevice(req.user.id, req.params.token);
  res.status(204).send();
};
