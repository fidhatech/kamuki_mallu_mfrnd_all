export type Role = "user" | "service_provider" | "admin";
export type CallType = "audio" | "video";

export interface SessionUser {
  id: string;
  phone: string | null;
  email: string | null;
  name: string;
  role: Role;
}

export interface OtpChannel {
  name: string;
  label: string;
}

export interface OtpChallenge {
  phone: string;
  challengeId: string;
  channel: string | null;
  expiresInSeconds: number;
  resendAvailableInSeconds: number;
}

// /api/auth/otp/verify answers with exactly one of these two shapes.
export type OtpVerifyResult =
  | { isNewUser: false; token: string; user: SessionUser }
  | { isNewUser: true; signupToken: string; phone: string };

export interface Provider {
  id: string;
  name: string;
  ratePerMinuteAudio: number;
  ratePerMinuteVideo: number;
  online: boolean;
}

export interface WalletTxn {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  reference: string | null;
  createdAt: string;
}

export interface WalletSnapshot {
  balance: number;
  transactions: WalletTxn[];
}

export interface IceServer {
  urls: string;
  username?: string;
  credential?: string;
}

export interface TurnCredentials {
  iceServers: IceServer[];
  ttl: number;
}

export type CallStatus =
  | "idle"
  | "ringing" // outgoing, waiting for provider
  | "incoming" // provider being rung
  | "ongoing"
  | "ended";

export type EndReason =
  | "ended_by_participant"
  | "insufficient_balance"
  | "server_restart";

export interface BillingTick {
  callId: string;
  minutesBilled: number;
  callerBalance: number;
}

export type LogKind = "out" | "in" | "info" | "credit" | "debit" | "error";

export interface LogEntry {
  id: number;
  ts: string;
  kind: LogKind;
  label: string;
  detail?: string;
}
