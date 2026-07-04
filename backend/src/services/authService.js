import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import ServiceProviderProfile from "../models/ServiceProviderProfile.js";
import Wallet from "../models/Wallet.js";
import { AppError } from "../utils/AppError.js";

const SALT_ROUNDS = 10;
const TOKEN_EXPIRY = "30d";

export const hashPassword = (password) => bcrypt.hash(password, SALT_ROUNDS);

export const comparePassword = (password, hash) => bcrypt.compare(password, hash);

const getJwtSecret = () => {
  if (!process.env.JWT_SECRET) {
    throw new Error("JWT_SECRET is not defined in environment variables.");
  }
  return process.env.JWT_SECRET;
};

export const signToken = ({ id, role }) =>
  jwt.sign({ sub: id.toString(), role }, getJwtSecret(), { expiresIn: TOKEN_EXPIRY });

export const verifyToken = (token) => jwt.verify(token, getJwtSecret());

const sanitizeUser = (user) => ({
  id: user._id.toString(),
  email: user.email,
  name: user.name,
  role: user.role,
});

export const registerUser = async ({ email, password, name, role }) => {
  if (!["user", "service_provider"].includes(role)) {
    throw new AppError(400, "role must be 'user' or 'service_provider'");
  }

  const normalizedEmail = email.toLowerCase();
  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    throw new AppError(409, "email already registered");
  }

  const passwordHash = await hashPassword(password);
  const user = await User.create({ email: normalizedEmail, passwordHash, name, role });

  if (role === "service_provider") {
    await ServiceProviderProfile.create({ userId: user._id });
  }
  await Wallet.create({ userId: user._id });

  return sanitizeUser(user);
};

export const loginUser = async ({ email, password }) => {
  const user = await User.findOne({ email: email.toLowerCase() }).select("+passwordHash");
  if (!user) {
    throw new AppError(401, "invalid credentials");
  }

  const valid = await comparePassword(password, user.passwordHash);
  if (!valid) {
    throw new AppError(401, "invalid credentials");
  }

  const token = signToken({ id: user._id, role: user.role });
  return { token, user: sanitizeUser(user) };
};
