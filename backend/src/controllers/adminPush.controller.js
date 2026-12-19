import {
  getStatus,
  listLog,
  listDevicesForUser,
  adminDeleteDevice,
  sendTest,
} from "../services/pushService.js";
import { audit, clientIp } from "../services/auditService.js";

export const getPushStatus = async (req, res) => {
  res.status(200).json(await getStatus());
};

export const getPushLog = async (req, res) => {
  const { cursor, limit, type, userId } = req.query;
  res.status(200).json(await listLog({ cursor, limit, type, userId }));
};

export const getUserDevices = async (req, res) => {
  res.status(200).json(await listDevicesForUser(req.params.id));
};

export const deleteDeviceAdmin = async (req, res) => {
  await adminDeleteDevice(req.params.id);
  await audit({
    action: "admin_device_removed",
    actorId: req.user.id,
    meta: { deviceId: req.params.id },
    ip: clientIp(req),
  });
  res.status(204).send();
};

export const postTestPush = async (req, res) => {
  const { userId, title, body } = req.body ?? {};
  const result = await sendTest(userId, { title, body });
  await audit({
    action: "admin_test_push",
    actorId: req.user.id,
    meta: { userId, outcome: result.outcome },
    ip: clientIp(req),
  });
  res.status(200).json(result);
};
