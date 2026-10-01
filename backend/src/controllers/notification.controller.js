import * as notificationService from "../services/notificationService.js";

export const getNotifications = async (req, res) => {
  res.json(
    await notificationService.list(req.user.id, { cursor: req.query.cursor, limit: req.query.limit })
  );
};

export const getUnreadCount = async (req, res) => {
  res.json({ unreadCount: await notificationService.unreadCount(req.user.id) });
};

export const postRead = async (req, res) => {
  res.json(await notificationService.markRead(req.user.id, req.params.id));
};

export const postReadAll = async (req, res) => {
  res.json(await notificationService.markAllRead(req.user.id));
};
