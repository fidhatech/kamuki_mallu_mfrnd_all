"use client";

import { useEffect, useRef, useState } from "react";
import { acceptFor, uploadMedia } from "../../lib/upload";
import type { ChatMessage, SessionUser } from "../../lib/types";
import type { Switchboard } from "../../lib/useSwitchboard";
import {
  Badge,
  Btn,
  Empty,
  MediaThumb,
  Note,
  Panel,
  Progress,
  reasonCopy,
} from "../ui";

export function ChatPanel({ user, sb }: { user: SessionUser; sb: Switchboard }) {
  const thread = sb.threads.find((t) => t.id === sb.activeThreadId) ?? null;

  useEffect(() => {
    sb.refreshThreads();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
      <Panel
        title="Inbox"
        right={
          <button
            onClick={() => sb.refreshThreads()}
            className="data text-xs text-dim hover:text-ink"
          >
            refresh
          </button>
        }
      >
        {sb.threads.length === 0 ? (
          <Empty>
            No conversations. Open a creator from <span className="text-teal">Discover</span>{" "}
            and hit Chat.
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {sb.threads.map((t) => (
              <li key={t.id}>
                <button
                  onClick={() => sb.selectThread(t.id)}
                  className={`w-full py-2.5 text-left transition ${
                    t.id === sb.activeThreadId ? "opacity-100" : "opacity-70 hover:opacity-100"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium text-ink">
                      {t.peer?.displayName ?? t.peer?.name ?? "unknown"}
                    </span>
                    {t.unreadCount > 0 && <Badge tone="amber">{t.unreadCount}</Badge>}
                  </div>
                  <div className="data mt-0.5 truncate text-[11px] text-dim">
                    {t.lastMessagePreview ?? "no messages yet"}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {thread ? (
        <Conversation user={user} sb={sb} />
      ) : (
        <Panel title="Conversation">
          <Empty>Pick a conversation.</Empty>
        </Panel>
      )}
    </div>
  );
}

function Conversation({ user, sb }: { user: SessionUser; sb: Switchboard }) {
  const [draft, setDraft] = useState("");
  const [uploading, setUploading] = useState<{ ratio: number; error?: string } | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const typingSent = useRef(false);

  const thread = sb.threads.find((t) => t.id === sb.activeThreadId);
  const peerId = thread
    ? thread.userId === user.id
      ? thread.creatorId
      : thread.userId
    : null;
  const session = sb.chatSession;
  // Only the user pays, so only the user starts a session. The creator replies inside it.
  const isPayer = thread?.userId === user.id;
  const sessionLive = session.active && session.threadId === sb.activeThreadId;
  const canSend = sessionLive || session.free;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [sb.messages.length]);

  const send = () => {
    const body = draft.trim();
    if (!body) return;
    sb.sendMessage({ type: "text", body });
    setDraft("");
    sb.setTyping(false);
    typingSent.current = false;
  };

  const onDraft = (v: string) => {
    setDraft(v);
    // Typing is never persisted; a stale indicator is worse than none.
    if (v && !typingSent.current) {
      sb.setTyping(true);
      typingSent.current = true;
    } else if (!v && typingSent.current) {
      sb.setTyping(false);
      typingSent.current = false;
    }
  };

  const attach = async (file: File) => {
    setUploading({ ratio: 0 });
    const res = await uploadMedia(file, "chat_attachment", (p) =>
      setUploading({ ratio: p.ratio, error: p.error }),
    );
    setUploading(null);
    if ("error" in res) {
      setUploading({ ratio: 0, error: res.error });
      return;
    }
    sb.sendMessage({
      type: file.type.startsWith("video/") ? "video" : "image",
      mediaId: res.mediaId,
    });
  };

  return (
    <Panel
      title={`Chat · ${thread?.peer?.displayName ?? thread?.peer?.name ?? ""}`}
      right={
        <span className="data text-xs text-dim">
          {session.free
            ? "free"
            : sessionLive
              ? `${session.minutesBilled} min · ${session.ratePerMinute}/min`
              : "no session"}
        </span>
      }
    >
      {/* Session strip — the billed-minutes meter, mirroring the call meter. */}
      <div
        className="mb-3 flex flex-wrap items-center justify-between gap-2 border border-line px-3 py-2"
        style={{ borderRadius: 3 }}
      >
        <div className="flex items-center gap-4">
          <div>
            <div className="eyebrow mb-0.5">Minutes billed</div>
            <div className="data text-2xl text-amber">
              {String(session.minutesBilled).padStart(2, "0")}
            </div>
          </div>
          <div>
            <div className="eyebrow mb-0.5">Payer balance</div>
            <div className="data text-2xl text-ink">
              {session.payerBalance === null ? "—" : session.payerBalance}
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          {sessionLive ? (
            <Btn tone="alert" onClick={sb.endChatSession}>
              End session
            </Btn>
          ) : (
            isPayer &&
            peerId && (
              <Btn tone="teal" onClick={() => sb.startChatSession(peerId)}>
                {session.endReason ? "Resume chat" : "Start chat"}
              </Btn>
            )
          )}
        </div>
      </div>

      {session.endReason && !sessionLive && (
        <Note tone={session.endReason === "insufficient_balance" ? "alert" : "amber"}>
          session ended · {session.endReason.replace(/_/g, " ")} · {session.minutesBilled} min
          billed
        </Note>
      )}

      {!isPayer && !sessionLive && (
        <Note tone="dim">
          Only the user starts a billed session — you can reply once they do.
        </Note>
      )}

      {sb.chatError && (
        <div className="mt-2 flex items-center justify-between gap-2">
          <Note tone="alert">
            {reasonCopy[sb.chatError.code] ?? sb.chatError.message}
          </Note>
          <button
            onClick={sb.dismissChatError}
            className="data text-xs text-dim hover:text-ink"
          >
            dismiss
          </button>
        </div>
      )}

      {/* Transcript */}
      <div className="mt-3 h-[380px] space-y-2 overflow-y-auto pr-1">
        {sb.hasOlderMessages && (
          <button
            onClick={sb.loadOlderMessages}
            className="data mx-auto block text-xs text-dim hover:text-ink"
          >
            load older
          </button>
        )}
        {sb.messages.length === 0 ? (
          <Empty>No messages yet.</Empty>
        ) : (
          sb.messages.map((m) => (
            <Bubble key={m.clientMessageId ?? m.id} m={m} mine={m.senderId === user.id} sb={sb} />
          ))
        )}
        {sb.typingPeer && (
          <div className="data text-[11px] text-dim">typing…</div>
        )}
        <div ref={bottomRef} />
      </div>

      {uploading && (
        <div className="mt-2">
          {uploading.error ? (
            <Note tone="alert">{uploading.error}</Note>
          ) : (
            <Progress ratio={uploading.ratio} label="uploading to S3" />
          )}
        </div>
      )}

      {/* Composer */}
      <div className="mt-3 flex gap-2">
        <input
          ref={fileRef}
          type="file"
          accept={acceptFor("chat_attachment")}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) attach(f);
            e.target.value = "";
          }}
        />
        <Btn tone="ghost" disabled={!canSend} onClick={() => fileRef.current?.click()}>
          +
        </Btn>
        <input
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && send()}
          disabled={!canSend}
          placeholder={canSend ? "Message…" : "Start a session to send"}
          className="flex-1 border border-line bg-panel-2 px-3 py-2 text-sm text-ink placeholder:text-dim focus:border-teal focus:outline-none disabled:opacity-40"
          style={{ borderRadius: 3 }}
        />
        <Btn tone="teal" disabled={!canSend || !draft.trim()} onClick={send}>
          Send
        </Btn>
      </div>

      <p className="data mt-2 text-[11px] text-dim">
        Attachments expire after 24h — the API stops serving them exactly on time, and an
        expired one stays in the transcript without a URL.
      </p>
    </Panel>
  );
}

function Bubble({
  m,
  mine,
  sb,
}: {
  m: ChatMessage;
  mine: boolean;
  sb: Switchboard;
}) {
  if (m.type === "system") {
    return (
      <div className="data py-1 text-center text-[11px] text-dim">{m.body}</div>
    );
  }

  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[75%] border px-3 py-2 ${
          mine ? "border-teal/40 bg-panel-2" : "border-line bg-panel-2"
        }`}
        style={{ borderRadius: 3 }}
      >
        {m.type === "text" ? (
          <p className="whitespace-pre-wrap break-words text-sm text-ink">{m.body}</p>
        ) : m.mediaExpired ? (
          <div className="data py-3 text-center text-[11px] text-dim">
            📷 photo expired
          </div>
        ) : m.media ? (
          <MediaThumb
            url={m.media.url}
            mimeType={m.media.mimeType}
            className="max-h-52 w-52"
          />
        ) : (
          <div className="data py-3 text-center text-[11px] text-dim">sending media…</div>
        )}

        <div className="data mt-1 flex items-center justify-end gap-2 text-[10px] text-dim">
          <span>{new Date(m.createdAt).toLocaleTimeString("en-GB", { hour12: false })}</span>
          {mine &&
            (m.failed ? (
              <button
                onClick={() => m.clientMessageId && sb.retryMessage(m.clientMessageId)}
                className="text-alert hover:underline"
              >
                retry
              </button>
            ) : m.pending ? (
              <span className="text-dim">sending</span>
            ) : m.readAt ? (
              <span className="text-teal">read</span>
            ) : (
              <span className="text-teal">sent</span>
            ))}
        </div>
      </div>
    </div>
  );
}
