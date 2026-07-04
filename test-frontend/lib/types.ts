export type Role = "user" | "service_provider" | "admin";
export type CallType = "audio" | "video";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface Provider {
  id: string;
  name: string;
  ratePerMinute: number;
  online: boolean;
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
