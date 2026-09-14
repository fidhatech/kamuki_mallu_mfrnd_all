"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";
import { api } from "./api";
import { getBaseUrl, getToken } from "./session";
import type {
  CallStatus,
  CallType,
  ChatMessage,
  ChatMessageType,
  ChatSessionState,
  ChatThread,
  EndReason,
  IceServer,
  LogEntry,
  LogKind,
  SessionUser,
} from "./types";

export interface CallState {
  status: CallStatus;
  callId: string | null;
  callType: CallType | null;
  role: "caller" | "provider" | null;
  peerName: string | null;
  peerId: string | null;
  endReason: EndReason | null;
}

export const IDLE_CHAT_SESSION: ChatSessionState = {
  sessionId: null,
  threadId: null,
  ratePerMinute: 0,
  free: false,
  minutesBilled: 0,
  payerBalance: null,
  startedAt: null,
  active: false,
  endReason: null,
};

// Ordering comes from the SERVER's createdAt, never the device clock — phone clocks are
// wrong, sometimes by minutes, and a message would jump position the moment it was acked.
const sortMessages = (list: ChatMessage[]) =>
  [...list].sort((a, b) => {
    const d = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    return d !== 0 ? d : a.id.localeCompare(b.id);
  });

const IDLE_CALL: CallState = {
  status: "idle",
  callId: null,
  callType: null,
  role: null,
  peerName: null,
  peerId: null,
  endReason: null,
};

export interface Switchboard {
  connected: boolean;
  socketError: string | null;
  call: CallState;
  minutesBilled: number;
  liveBalance: number | null;
  lastTickAt: number;
  log: LogEntry[];
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  initiate: (providerId: string, callType: CallType) => void;
  accept: () => void;
  reject: () => void;
  hangUp: () => void;
  clearLog: () => void;

  /* ---- chat ---- */
  threads: ChatThread[];
  activeThreadId: string | null;
  messages: ChatMessage[];
  chatSession: ChatSessionState;
  chatError: { code: string; message: string } | null;
  typingPeer: boolean;
  openThread: (creatorId: string) => Promise<string | null>;
  selectThread: (threadId: string | null) => void;
  refreshThreads: () => Promise<void>;
  loadOlderMessages: () => Promise<void>;
  hasOlderMessages: boolean;
  startChatSession: (creatorId: string) => void;
  endChatSession: () => void;
  sendMessage: (input: {
    type?: ChatMessageType;
    body?: string;
    mediaId?: string;
  }) => void;
  retryMessage: (clientMessageId: string) => void;
  setTyping: (isTyping: boolean) => void;
  dismissChatError: () => void;
}

export function useSwitchboard(user: SessionUser | null): Switchboard {
  const [connected, setConnected] = useState(false);
  const [socketError, setSocketError] = useState<string | null>(null);
  const [call, setCall] = useState<CallState>(IDLE_CALL);
  const [minutesBilled, setMinutesBilled] = useState(0);
  const [liveBalance, setLiveBalance] = useState<number | null>(null);
  const [lastTickAt, setLastTickAt] = useState(0);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);

  // --- chat ---
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>(null);
  const [chatSession, setChatSession] = useState<ChatSessionState>(IDLE_CHAT_SESSION);
  const [chatError, setChatError] = useState<{ code: string; message: string } | null>(
    null,
  );
  const [typingPeer, setTypingPeer] = useState(false);
  const activeThreadRef = useRef<string | null>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const outbox = useRef<Map<string, { threadId: string; type: ChatMessageType; body?: string; mediaId?: string }>>(
    new Map(),
  );

  const socketRef = useRef<Socket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingIce = useRef<RTCIceCandidateInit[]>([]);
  const logId = useRef(0);
  const callRef = useRef<CallState>(IDLE_CALL);
  useEffect(() => {
    callRef.current = call;
  }, [call]);
  useEffect(() => {
    activeThreadRef.current = activeThreadId;
  }, [activeThreadId]);

  const addLog = useCallback(
    (kind: LogKind, label: string, detail?: string) => {
      logId.current += 1;
      const entry: LogEntry = {
        id: logId.current,
        ts: new Date().toLocaleTimeString("en-GB", { hour12: false }),
        kind,
        label,
        detail,
      };
      setLog((prev) => [entry, ...prev].slice(0, 200));
    },
    [],
  );

  const clearLog = useCallback(() => setLog([]), []);

  const teardownMedia = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    pendingIce.current = [];
    setLocalStream(null);
    setRemoteStream(null);
  }, []);

  const resetCall = useCallback(() => {
    teardownMedia();
    setCall(IDLE_CALL);
    setMinutesBilled(0);
    setLiveBalance(null);
  }, [teardownMedia]);

  // Capture local media, degrading gracefully: video call with no camera
  // falls back to audio-only; no devices at all falls back to receive-only.
  const acquireLocalMedia = useCallback(
    async (wantVideo: boolean): Promise<MediaStream | null> => {
      const attempts: MediaStreamConstraints[] = wantVideo
        ? [{ audio: true, video: true }, { audio: true, video: false }]
        : [{ audio: true, video: false }];
      for (const constraints of attempts) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia(constraints);
          if (wantVideo && !constraints.video) {
            addLog(
              "info",
              "No camera — sending audio only",
              "you'll still receive the peer's video",
            );
          }
          return stream;
        } catch {
          /* try the next, less demanding constraint set */
        }
      }
      addLog(
        "info",
        "No mic or camera — receive-only",
        "you'll still see/hear the peer",
      );
      return null;
    },
    [addLog],
  );

  // Build the RTCPeerConnection, wire relay + media. Returns the pc.
  // The caller (offerer) adds receive-only transceivers for any track kind it
  // can't send, so the SDP still carries those m-lines and it receives them.
  const buildPeer = useCallback(
    async (
      callId: string,
      callType: CallType,
      role: "caller" | "answerer",
    ) => {
      let iceServers: IceServer[] = [
        { urls: "stun:stun.l.google.com:19302" },
      ];
      const turn = await api.turnCredentials();
      if (turn.ok && turn.data) {
        iceServers = turn.data.iceServers;
        addLog("info", "TURN credentials fetched", `${iceServers.length} ICE servers`);
      } else {
        addLog(
          "error",
          "TURN fetch failed — using public STUN",
          turn.error,
        );
      }

      const pc = new RTCPeerConnection({ iceServers });
      pcRef.current = pc;

      const remote = new MediaStream();
      setRemoteStream(remote);
      pc.ontrack = (ev) => {
        ev.streams[0]?.getTracks().forEach((t) => remote.addTrack(t));
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          socketRef.current?.emit("call:ice-candidate", {
            callId,
            payload: ev.candidate.toJSON(),
          });
        }
      };

      const wantVideo = callType === "video";
      const media = await acquireLocalMedia(wantVideo);
      if (media) {
        localStreamRef.current = media;
        setLocalStream(media);
        media.getTracks().forEach((track) => pc.addTrack(track, media));
      }

      if (role === "caller") {
        const haveAudio = !!media?.getAudioTracks().length;
        const haveVideo = !!media?.getVideoTracks().length;
        if (!haveAudio) pc.addTransceiver("audio", { direction: "recvonly" });
        if (wantVideo && !haveVideo) {
          pc.addTransceiver("video", { direction: "recvonly" });
        }
      }

      return pc;
    },
    [addLog, acquireLocalMedia],
  );

  const flushIce = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || !pc.remoteDescription) return;
    for (const cand of pendingIce.current) {
      try {
        await pc.addIceCandidate(cand);
      } catch {
        /* ignore late/duplicate candidates */
      }
    }
    pendingIce.current = [];
  }, []);

  // Connect the socket whenever we have an authenticated user.
  useEffect(() => {
    if (!user) return;
    const token = getToken();
    if (!token) return;

    const socket = io(getBaseUrl(), {
      auth: { token },
      transports: ["websocket", "polling"],
      forceNew: true,
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnected(true);
      setSocketError(null);
      addLog("info", "Socket connected", socket.id);
    });
    socket.on("disconnect", (reason) => {
      setConnected(false);
      addLog("info", "Socket disconnected", reason);
    });
    socket.on("connect_error", (err) => {
      setConnected(false);
      setSocketError(err.message);
      addLog("error", "Socket connect_error", err.message);
    });

    // --- Signaling / lifecycle ---
    socket.on(
      "call:ring",
      (p: { callId: string; callerName: string; callerId: string; callType: CallType }) => {
        addLog("in", "call:ring", `${p.callerName} · ${p.callType}`);
        setCall({
          status: "incoming",
          callId: p.callId,
          callType: p.callType,
          role: "provider",
          peerName: p.callerName,
          peerId: p.callerId,
          endReason: null,
        });
      },
    );

    socket.on("call:initiated", (p: { callId: string }) => {
      addLog("in", "call:initiated", p.callId);
    });

    socket.on("call:accepted", async (p: { callId: string }) => {
      addLog("in", "call:accepted", p.callId);
      const cur = callRef.current;
      setCall((c) => ({ ...c, status: "ongoing" }));
      // The caller is the WebRTC offerer.
      if (cur.role === "caller" && cur.callType) {
        try {
          const pc = await buildPeer(p.callId, cur.callType, "caller");
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit("call:offer", { callId: p.callId, payload: offer });
          addLog("out", "call:offer", "SDP offer sent");
        } catch (err) {
          addLog("error", "getUserMedia/offer failed", String(err));
        }
      }
    });

    socket.on(
      "call:offer",
      async (p: { callId: string; payload: RTCSessionDescriptionInit }) => {
        addLog("in", "call:offer", "SDP offer received");
        const cur = callRef.current;
        if (!cur.callType) return;
        try {
          const pc = await buildPeer(p.callId, cur.callType, "answerer");
          await pc.setRemoteDescription(p.payload);
          await flushIce();
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit("call:answer", { callId: p.callId, payload: answer });
          addLog("out", "call:answer", "SDP answer sent");
        } catch (err) {
          addLog("error", "answer failed", String(err));
        }
      },
    );

    socket.on(
      "call:answer",
      async (p: { payload: RTCSessionDescriptionInit }) => {
        addLog("in", "call:answer", "SDP answer received");
        try {
          await pcRef.current?.setRemoteDescription(p.payload);
          await flushIce();
        } catch (err) {
          addLog("error", "setRemoteDescription failed", String(err));
        }
      },
    );

    socket.on(
      "call:ice-candidate",
      async (p: { payload: RTCIceCandidateInit }) => {
        const pc = pcRef.current;
        if (pc?.remoteDescription) {
          try {
            await pc.addIceCandidate(p.payload);
          } catch {
            /* ignore */
          }
        } else {
          pendingIce.current.push(p.payload);
        }
      },
    );

    socket.on("call:rejected", (p: { callId: string }) => {
      addLog("in", "call:rejected", p.callId);
      setCall((c) => ({ ...c, status: "ended", endReason: null }));
      teardownMedia();
    });

    socket.on("call:missed", (p: { callId: string }) => {
      addLog("in", "call:missed", p.callId);
      setCall((c) => ({ ...c, status: "ended" }));
      teardownMedia();
    });

    socket.on("call:cancelled", (p: { callId: string }) => {
      addLog("in", "call:cancelled", p.callId);
      setCall((c) => ({ ...c, status: "ended" }));
      teardownMedia();
    });

    socket.on(
      "call:ended",
      (p: { callId: string; reason: EndReason }) => {
        addLog(
          p.reason === "insufficient_balance" ? "error" : "in",
          "call:ended",
          p.reason,
        );
        setCall((c) => ({ ...c, status: "ended", endReason: p.reason }));
        teardownMedia();
      },
    );

    // --- Billing ---
    socket.on(
      "call:billing-tick",
      (p: { callId: string; minutesBilled: number; callerBalance: number }) => {
        setMinutesBilled(p.minutesBilled);
        setLiveBalance(p.callerBalance);
        setLastTickAt(Date.now());
        addLog(
          "debit",
          `billing-tick · min ${p.minutesBilled}`,
          `caller balance ${p.callerBalance}`,
        );
      },
    );

    // --- Errors ---
    socket.on("call:error", (p: { code: string; message: string }) => {
      addLog("error", `call:error · ${p.code}`, p.message);
      setCall((c) =>
        c.status === "ringing" ? { ...c, status: "ended" } : c,
      );
    });


    /* ═══════════════════ Chat ═══════════════════ */

    socket.on(
      "chat:session:started",
      (p: {
        sessionId: string | null;
        threadId: string;
        ratePerMinute: number;
        startedAt: string;
        free?: boolean;
        resumed?: boolean;
      }) => {
        addLog(
          "in",
          "chat:session:started",
          p.free ? "free chat — no session" : `${p.sessionId} · ${p.ratePerMinute}/min`,
        );
        setChatSession({
          sessionId: p.sessionId,
          threadId: p.threadId,
          ratePerMinute: p.ratePerMinute,
          free: Boolean(p.free),
          minutesBilled: 0,
          payerBalance: null,
          startedAt: p.startedAt,
          active: true,
          endReason: null,
        });
        setActiveThreadId((cur) => cur ?? p.threadId);
      },
    );

    socket.on(
      "chat:session:billing-tick",
      (p: { sessionId: string; minutesBilled: number; payerBalance: number }) => {
        addLog(
          "debit",
          `chat billing-tick · min ${p.minutesBilled}`,
          `payer balance ${p.payerBalance}`,
        );
        setChatSession((s) => ({
          ...s,
          minutesBilled: p.minutesBilled,
          payerBalance: p.payerBalance,
        }));
        setLastTickAt(Date.now());
        // The user side of a chat is also the wallet holder; keep the header honest.
        setLiveBalance(p.payerBalance);
      },
    );

    socket.on(
      "chat:session:ended",
      (p: { sessionId: string; reason: string; minutesBilled: number }) => {
        addLog(
          p.reason === "insufficient_balance" ? "error" : "in",
          "chat:session:ended",
          `${p.reason} · ${p.minutesBilled} min`,
        );
        setChatSession((s) => ({
          ...s,
          active: false,
          minutesBilled: p.minutesBilled,
          endReason: p.reason,
        }));
      },
    );

    socket.on("chat:message:ack", (p: {
      clientMessageId: string | null;
      messageId: string;
      createdAt: string;
      duplicate: boolean;
    }) => {
      addLog(
        "in",
        "chat:message:ack",
        p.duplicate ? `${p.messageId} (duplicate — retry was safe)` : p.messageId,
      );
      if (p.clientMessageId) outbox.current.delete(p.clientMessageId);
      // Promote the optimistic row: take the SERVER's id and timestamp, then re-sort.
      // The device clock is not authoritative for ordering.
      setMessages((prev) =>
        sortMessages(
          prev.map((m) =>
            m.clientMessageId && m.clientMessageId === p.clientMessageId
              ? { ...m, id: p.messageId, createdAt: p.createdAt, pending: false, failed: false }
              : m,
          ),
        ),
      );
    });

    socket.on("chat:message:new", (m: ChatMessage) => {
      addLog("in", "chat:message:new", `${m.type} · ${m.body ?? m.mediaId ?? ""}`);

      if (m.threadId === activeThreadRef.current) {
        setMessages((prev) => {
          // Our own message comes back here too — match the optimistic row FIRST.
          if (m.clientMessageId) {
            const idx = prev.findIndex((x) => x.clientMessageId === m.clientMessageId);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = { ...m, pending: false, failed: false };
              return sortMessages(next);
            }
          }
          if (prev.some((x) => x.id === m.id)) return prev;
          return sortMessages([...prev, m]);
        });
      }

      // Keep the inbox live even when the thread is not open.
      setThreads((prev) =>
        prev.map((t) =>
          t.id === m.threadId
            ? {
                ...t,
                lastMessageAt: m.createdAt,
                lastMessagePreview:
                  m.type === "text" || m.type === "system"
                    ? (m.body ?? "")
                    : m.type === "image"
                      ? "📷 Photo"
                      : "🎥 Video",
                unreadCount:
                  m.threadId === activeThreadRef.current || m.senderId === user.id
                    ? t.unreadCount
                    : t.unreadCount + 1,
              }
            : t,
        ),
      );
    });

    socket.on(
      "chat:message:read",
      (p: { threadId: string; upToMessageId: string | null; readerId: string }) => {
        addLog("in", "chat:message:read", p.threadId);
        if (p.threadId !== activeThreadRef.current) return;
        setMessages((prev) =>
          prev.map((m) =>
            m.senderId === user.id && !m.readAt
              ? { ...m, readAt: new Date().toISOString() }
              : m,
          ),
        );
      },
    );

    socket.on(
      "chat:typing",
      (p: { threadId: string; userId: string; isTyping: boolean }) => {
        if (p.threadId !== activeThreadRef.current || p.userId === user.id) return;
        setTypingPeer(p.isTyping);
        if (typingTimer.current) clearTimeout(typingTimer.current);
        if (p.isTyping) {
          typingTimer.current = setTimeout(() => setTypingPeer(false), 4000);
        }
      },
    );

    socket.on("chat:error", (p: { code: string; message: string }) => {
      addLog("error", `chat:error · ${p.code}`, p.message);
      setChatError(p);
      if (p.code === "insufficient_balance" || p.code === "blocked") {
        setChatSession((s) => ({ ...s, active: false }));
      }
    });

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      setConnected(false);
      teardownMedia();
      setCall(IDLE_CALL);
      setChatSession(IDLE_CHAT_SESSION);
      setTypingPeer(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const initiate = useCallback(
    (providerId: string, callType: CallType) => {
      if (!socketRef.current) return;
      setCall({
        status: "ringing",
        callId: null,
        callType,
        role: "caller",
        peerName: null,
        peerId: providerId,
        endReason: null,
      });
      setMinutesBilled(0);
      setLiveBalance(null);
      socketRef.current.emit("call:initiate", { providerId, callType });
      addLog("out", "call:initiate", `${providerId} · ${callType}`);
    },
    [addLog],
  );

  const accept = useCallback(() => {
    const cur = callRef.current;
    if (!socketRef.current || !cur.callId) return;
    socketRef.current.emit("call:accept", { callId: cur.callId });
    addLog("out", "call:accept", cur.callId);
  }, [addLog]);

  const reject = useCallback(() => {
    const cur = callRef.current;
    if (!socketRef.current || !cur.callId) return;
    socketRef.current.emit("call:reject", { callId: cur.callId });
    addLog("out", "call:reject", cur.callId);
    setCall(IDLE_CALL);
  }, [addLog]);

  const hangUp = useCallback(() => {
    const cur = callRef.current;
    if (socketRef.current && cur.callId) {
      socketRef.current.emit("call:end", { callId: cur.callId });
      addLog("out", "call:end", cur.callId);
    }
    resetCall();
  }, [addLog, resetCall]);


  /* ═══════════════════ Chat actions ═══════════════════ */

  const refreshThreads = useCallback(async () => {
    const res = await api.threads({ limit: 30 });
    if (res.ok && res.data) setThreads(res.data.threads);
  }, []);

  const selectThread = useCallback(
    (threadId: string | null) => {
      setActiveThreadId(threadId);
      setMessages([]);
      setOlderCursor(null);
      setTypingPeer(false);
      if (!threadId) return;

      (async () => {
        const res = await api.messages(threadId, { limit: 30 });
        if (res.ok && res.data) {
          // The API returns newest-first for backward paging; the transcript reads oldest-first.
          setMessages(sortMessages(res.data.messages));
          setOlderCursor(res.data.nextCursor);
        }
        const newest = res.data?.messages[0]?.id;
        await api.markRead(threadId, newest);
        setThreads((prev) =>
          prev.map((t) => (t.id === threadId ? { ...t, unreadCount: 0 } : t)),
        );
        socketRef.current?.emit("chat:message:read", {
          threadId,
          upToMessageId: newest,
        });
      })();
    },
    [],
  );

  const loadOlderMessages = useCallback(async () => {
    const threadId = activeThreadRef.current;
    if (!threadId || !olderCursor) return;
    const res = await api.messages(threadId, { cursor: olderCursor, limit: 30 });
    if (res.ok && res.data) {
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return sortMessages([
          ...prev,
          ...res.data!.messages.filter((m) => !seen.has(m.id)),
        ]);
      });
      setOlderCursor(res.data.nextCursor);
    }
  }, [olderCursor]);

  const openThread = useCallback(
    async (creatorId: string) => {
      const res = await api.openThread(creatorId);
      if (!res.ok || !res.data) {
        addLog("error", "open thread failed", res.error);
        setChatError({ code: String(res.status), message: res.error ?? "failed" });
        return null;
      }
      addLog("out", "POST /api/chat/threads", res.data.id);
      await refreshThreads();
      selectThread(res.data.id);
      return res.data.id;
    },
    [addLog, refreshThreads, selectThread],
  );

  const startChatSession = useCallback(
    (creatorId: string) => {
      setChatError(null);
      socketRef.current?.emit("chat:session:start", { creatorId });
      addLog("out", "chat:session:start", creatorId);
    },
    [addLog],
  );

  const endChatSession = useCallback(() => {
    const sessionId = chatSession.sessionId;
    if (!sessionId) {
      setChatSession(IDLE_CHAT_SESSION);
      return;
    }
    socketRef.current?.emit("chat:session:end", { sessionId });
    addLog("out", "chat:session:end", sessionId);
  }, [addLog, chatSession.sessionId]);

  const emitSend = useCallback(
    (
      threadId: string,
      clientMessageId: string,
      payload: { type: ChatMessageType; body?: string; mediaId?: string },
    ) => {
      socketRef.current?.emit("chat:message:send", {
        threadId,
        clientMessageId,
        ...payload,
      });
      addLog("out", "chat:message:send", payload.body ?? payload.mediaId ?? payload.type);
    },
    [addLog],
  );

  const sendMessage = useCallback(
    ({
      type = "text",
      body,
      mediaId,
    }: {
      type?: ChatMessageType;
      body?: string;
      mediaId?: string;
    }) => {
      const threadId = activeThreadRef.current;
      if (!threadId) return;

      // A client-generated id is what makes a retry idempotent AND what lets the ack find
      // the optimistic row. Never regenerate it for a retry.
      const clientMessageId =
        globalThis.crypto?.randomUUID?.() ?? `c-${Date.now()}-${Math.random()}`;

      outbox.current.set(clientMessageId, { threadId, type, body, mediaId });

      setMessages((prev) =>
        sortMessages([
          ...prev,
          {
            id: clientMessageId,
            threadId,
            senderId: user?.id ?? "",
            type,
            body: body ?? null,
            mediaId: mediaId ?? null,
            media: null,
            mediaExpired: false,
            sessionId: chatSession.sessionId,
            clientMessageId,
            readAt: null,
            createdAt: new Date().toISOString(),
            pending: true,
          },
        ]),
      );

      emitSend(threadId, clientMessageId, { type, body, mediaId });

      // A missing ack does NOT mean the message failed — the server persists before it
      // broadcasts. Mark it stalled so the user can retry with the SAME id.
      setTimeout(() => {
        setMessages((prev) =>
          prev.map((m) =>
            m.clientMessageId === clientMessageId && m.pending
              ? { ...m, pending: false, failed: true }
              : m,
          ),
        );
      }, 10_000);
    },
    [chatSession.sessionId, emitSend, user?.id],
  );

  const retryMessage = useCallback(
    (clientMessageId: string) => {
      const queued = outbox.current.get(clientMessageId);
      if (!queued) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.clientMessageId === clientMessageId
            ? { ...m, pending: true, failed: false }
            : m,
        ),
      );
      emitSend(queued.threadId, clientMessageId, {
        type: queued.type,
        body: queued.body,
        mediaId: queued.mediaId,
      });
    },
    [emitSend],
  );

  const setTyping = useCallback((isTyping: boolean) => {
    const threadId = activeThreadRef.current;
    if (!threadId) return;
    socketRef.current?.emit("chat:typing", { threadId, isTyping });
  }, []);

  const dismissChatError = useCallback(() => setChatError(null), []);

  return {
    connected,
    socketError,
    call,
    minutesBilled,
    liveBalance,
    lastTickAt,
    log,
    localStream,
    remoteStream,
    initiate,
    accept,
    reject,
    hangUp,
    clearLog,

    threads,
    activeThreadId,
    messages,
    chatSession,
    chatError,
    typingPeer,
    openThread,
    selectThread,
    refreshThreads,
    loadOlderMessages,
    hasOlderMessages: Boolean(olderCursor),
    startChatSession,
    endChatSession,
    sendMessage,
    retryMessage,
    setTyping,
    dismissChatError,
  };
}
