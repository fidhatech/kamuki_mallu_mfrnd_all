import mongoose from "mongoose";
import { AppError } from "./AppError.js";

// A malformed id is the caller's mistake, not a server fault. Without this, Mongoose throws
// a CastError deep inside a query and the global handler reports it as a 500.
export const isObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value ?? ""));

export const requireObjectId = (value, label = "id") => {
  if (!isObjectId(value)) {
    throw new AppError(400, `${label} must be a valid id`);
  }
  return String(value);
};
