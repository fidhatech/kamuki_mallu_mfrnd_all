"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";
import { api } from "./api";
import { getBaseUrl, getToken } from "./session";
import type {
  CallStatus,
  CallType,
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

  const socketRef = useRef<Socket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pendingIce = useRef<RTCIceCandidateInit[]>([]);
  const logId = useRef(0);
  const callRef = useRef<CallState>(IDLE_CALL);
  useEffect(() => {
    callRef.current = call;
  }, [call]);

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

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      setConnected(false);
      teardownMedia();
      setCall(IDLE_CALL);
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
  };
}
