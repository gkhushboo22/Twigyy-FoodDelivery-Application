"use client";

import { useState } from "react";

export interface ConversationListItem {
  id: string;
  title: string;
  messageCount: number;
  updatedAt: string;
  hasOrder: boolean;
}

function formatUpdatedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function ChatSidebar({
  conversations,
  activeConversationId,
  busy,
  onSelect,
  onNewChat,
  onDelete,
}: {
  conversations: ConversationListItem[];
  activeConversationId: string | null;
  busy: boolean;
  onSelect: (conversationId: string) => void;
  onNewChat: () => void;
  onDelete: (conversationId: string) => void;
}) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  return (
    <aside className="flex max-h-[60vh] flex-col rounded-xl border border-neutral-200 bg-white p-3 lg:h-full lg:max-h-full">
      <button
        type="button"
        disabled={busy}
        onClick={onNewChat}
        className="w-full rounded-lg bg-neutral-900 px-3 py-2 text-xs font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
      >
        + New chat
      </button>

      <p className="mt-3 px-1 text-[11px] font-medium uppercase tracking-wide text-neutral-400">
        Chat History
      </p>

      {conversations.length === 0 ? (
        <p className="mt-2 px-1 text-xs text-neutral-500">
          Your past chats will appear here.
        </p>
      ) : (
        <ul className="mt-2 flex-1 space-y-1 overflow-y-auto pr-0.5">
          {conversations.map((item) => {
            const isActive = item.id === activeConversationId;
            const isConfirming = item.id === confirmDeleteId;
            return (
              <li
                key={item.id}
                className={
                  isActive
                    ? "rounded-lg border border-neutral-300 bg-neutral-100 p-2"
                    : "rounded-lg border border-transparent p-2 hover:bg-neutral-50"
                }
              >
                {isConfirming ? (
                  <div className="space-y-1.5 text-xs">
                    <p className="font-medium text-red-800">Delete this chat?</p>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDelete(item.id);
                        }}
                        className="flex-1 rounded bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        Delete
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(null)}
                        className="flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-100"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onSelect(item.id)}
                      className="min-w-0 flex-1 text-left disabled:opacity-60"
                    >
                      <p className="truncate text-xs font-medium text-neutral-900">
                        {item.title}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-neutral-500">
                        <span>{formatUpdatedAt(item.updatedAt)}</span>
                        <span>·</span>
                        <span>{item.messageCount} msgs</span>
                        {item.hasOrder ? (
                          <span className="rounded bg-green-100 px-1 py-px text-[10px] font-medium text-green-800">
                            Ordered
                          </span>
                        ) : null}
                      </p>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Delete ${item.title}`}
                      onClick={() => setConfirmDeleteId(item.id)}
                      className="rounded px-1 text-xs text-neutral-400 hover:bg-neutral-200 hover:text-red-700 disabled:opacity-50"
                    >
                      ×
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
