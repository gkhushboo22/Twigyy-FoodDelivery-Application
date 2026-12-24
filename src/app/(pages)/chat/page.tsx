"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CartPanel, type CartPanelState } from "@/components/CartPanel";
import {
  ChatMessages,
  type ChatProfileSummary,
  type UiChatMessage,
} from "@/components/ChatMessages";
import {
  ChatSidebar,
  type ConversationListItem,
} from "@/components/ChatSidebar";
import { OrderStatusCard } from "@/components/OrderStatusCard";
import type { ToolTraceItem } from "@/components/ToolTrace";

interface StoredMsg {
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolTraceItem[];
}

export default function ChatPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);
  const [profile, setProfile] = useState<ChatProfileSummary | null>(null);
  const [showWelcome, setShowWelcome] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [showHistoryMobile, setShowHistoryMobile] = useState(false);
  const [switchingChat, setSwitchingChat] = useState(false);
  const [messages, setMessages] = useState<UiChatMessage[]>([]);
  const [cart, setCart] = useState<CartPanelState | null>(null);
  const [chatExclusions, setChatExclusions] = useState<string[]>([]);
  const [maxTotal, setMaxTotal] = useState<number | null>(null);
  const [lastOrderId, setLastOrderId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [cartBusy, setCartBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshCart = useCallback(async () => {
    const res = await fetch("/api/cart");
    if (res.status === 401) {
      setUnauthorized(true);
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as CartPanelState;
      setCart(data);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const isWelcome =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("welcome") === "1";

    async function load() {
      try {
        const [profileRes, chatRes, cartRes] = await Promise.all([
          fetch("/api/profile"),
          fetch("/api/chat"),
          fetch("/api/cart"),
        ]);

        if (!active) return;
        if (
          profileRes.status === 401 ||
          chatRes.status === 401 ||
          cartRes.status === 401
        ) {
          setUnauthorized(true);
          router.replace("/login");
          return;
        }

        if (isWelcome) {
          setShowWelcome(true);
        }

        if (profileRes.ok) {
          setProfile((await profileRes.json()) as ChatProfileSummary);
        }

        if (cartRes.ok) {
          setCart((await cartRes.json()) as CartPanelState);
        }

        if (chatRes.ok) {
          const data = (await chatRes.json()) as {
            conversation: {
              id: string;
              messages: StoredMsg[];
              excludeAllergens: string[];
              maxTotal: number | null;
              lastOrderId: string | null;
            } | null;
            conversations?: ConversationListItem[];
          };
          if (data.conversations) {
            setConversations(data.conversations);
          }
          if (data.conversation) {
            setConversationId(data.conversation.id);
            setChatExclusions(data.conversation.excludeAllergens);
            setMaxTotal(data.conversation.maxTotal);
            setLastOrderId(data.conversation.lastOrderId);
            setMessages(
              data.conversation.messages.map((m, idx) => ({
                id: `${data.conversation!.id}-${idx}`,
                role: m.role,
                content: m.content,
                toolCalls: m.toolCalls,
              })),
            );
          }
        }
      } catch {
        if (active) setError("Failed to load chat. Please refresh.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [router]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    setError(null);
    setSending(true);
    setInput("");

    const userMsgId = `u-${Date.now()}`;
    const assistantMsgId = `a-${Date.now()}`;

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", content: trimmed },
      { id: assistantMsgId, role: "assistant", content: "", toolCalls: [] },
    ]);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: trimmed,
          conversationId,
        }),
      });

      if (response.status === 401) {
        setUnauthorized(true);
        return;
      }

      if (!response.ok || !response.body) {
        const errData = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(errData.error?.message ?? "Could not reach Genie.");
        setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";

        for (const chunk of chunks) {
          const line = chunk
            .split("\n")
            .find((entry) => entry.startsWith("data: "));
          if (!line) continue;

          const event = JSON.parse(line.slice(6)) as {
            type: string;
            conversationId?: string;
            trace?: ToolTraceItem;
            text?: string;
            lastOrderId?: string | null;
            excludeAllergens?: string[];
            maxTotal?: number | null;
            message?: string;
            code?: string;
          };

          if (event.type === "meta" && event.conversationId) {
            setConversationId(event.conversationId);
          } else if (event.type === "tool" && event.trace) {
            const trace = event.trace;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, toolCalls: [...(m.toolCalls ?? []), trace] }
                  : m,
              ),
            );
            void refreshCart();
          } else if (event.type === "text_delta" && event.text) {
            const chunkText = event.text;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: m.content + chunkText }
                  : m,
              ),
            );
          } else if (event.type === "state") {
            if (event.excludeAllergens) setChatExclusions(event.excludeAllergens);
            if (event.maxTotal !== undefined) setMaxTotal(event.maxTotal);
            if (event.lastOrderId !== undefined) setLastOrderId(event.lastOrderId);
            void refreshCart();
          } else if (event.type === "done") {
            void fetch("/api/chat")
              .then(async (res) => {
                if (!res.ok) return;
                const historyData = (await res.json()) as {
                  conversations?: ConversationListItem[];
                };
                if (historyData.conversations) {
                  setConversations(historyData.conversations);
                }
              })
              .catch(() => {});
          } else if (event.type === "error") {
            const friendly =
              event.code === "RATE_LIMITED"
                ? "Genie is temporarily busy due to free-tier rate limits. Please wait a few seconds and try again."
                : event.message ?? "Something went wrong.";
            setError(friendly);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId && !m.content
                  ? { ...m, content: friendly }
                  : m,
              ),
            );
          }
        }
      }
    } catch {
      setError("Network error while talking to Genie.");
    } finally {
      setSending(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await sendMessage(input);
  }

  async function handleAdjustQuantity(dishId: string, nextQty: number) {
    setCartBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dishId,
          quantity: Math.max(0, nextQty),
          mode: "set",
        }),
      });
      if (res.ok) {
        setCart((await res.json()) as CartPanelState);
      } else {
        const errData = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setError(errData.error?.message ?? "Could not update cart.");
      }
    } catch {
      setError("Network error while updating cart.");
    } finally {
      setCartBusy(false);
    }
  }

  function handleNewChat() {
    setConversationId(null);
    setMessages([]);
    setChatExclusions([]);
    setMaxTotal(null);
    setLastOrderId(null);
    setShowHistoryMobile(false);
    setError(null);
  }

  async function handleSelectConversation(id: string) {
    if (sending || switchingChat) return;
    setSwitchingChat(true);
    setError(null);
    try {
      const res = await fetch(`/api/chat?conversationId=${encodeURIComponent(id)}`);
      if (res.status === 401) {
        setUnauthorized(true);
        router.replace("/login");
        return;
      }
      if (!res.ok) {
        setError("Could not load that chat.");
        return;
      }
      const data = (await res.json()) as {
        conversation: {
          id: string;
          messages: StoredMsg[];
          excludeAllergens: string[];
          maxTotal: number | null;
          lastOrderId: string | null;
        } | null;
        conversations?: ConversationListItem[];
      };
      if (data.conversations) {
        setConversations(data.conversations);
      }
      if (data.conversation) {
        setConversationId(data.conversation.id);
        setChatExclusions(data.conversation.excludeAllergens);
        setMaxTotal(data.conversation.maxTotal);
        setLastOrderId(data.conversation.lastOrderId);
        setMessages(
          data.conversation.messages.map((m, idx) => ({
            id: `${data.conversation!.id}-${idx}`,
            role: m.role,
            content: m.content,
            toolCalls: m.toolCalls,
          })),
        );
        setShowHistoryMobile(false);
      }
    } catch {
      setError("Network error while loading chat.");
    } finally {
      setSwitchingChat(false);
    }
  }

  async function handleDeleteConversation(id: string) {
    setError(null);
    try {
      const res = await fetch(`/api/chat/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setError("Could not delete that chat.");
        return;
      }
      setConversations((prev) => prev.filter((item) => item.id !== id));
      if (conversationId === id) {
        handleNewChat();
      }
    } catch {
      setError("Network error while deleting chat.");
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  if (loading) {
    return (
      <main className="mx-auto max-w-5xl px-6 py-12 text-sm text-neutral-600">
        Loading Genie...
      </main>
    );
  }

  if (unauthorized) {
    return (
      <main className="mx-auto max-w-md px-6 py-12">
        <h1 className="text-xl font-semibold">Sign in required</h1>
        <p className="mt-2 text-sm text-neutral-600">
          Log in to order safely with Twiggy Genie.
        </p>
        <div className="mt-4 flex gap-3">
          <Link
            href="/login"
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white"
          >
            Log in
          </Link>
          <Link
            href="/signup"
            className="rounded-md border border-neutral-300 bg-white px-4 py-2 text-sm font-medium"
          >
            Sign up
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-7xl flex-col gap-4 px-4 py-4 sm:px-6 lg:h-screen lg:overflow-hidden">
      <header className="flex shrink-0 flex-col gap-2 border-b border-neutral-200 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-semibold">Twiggy Genie</h1>
            <p className="text-xs text-neutral-500">
              Natural-language food ordering with live cart and safety guardrails.
            </p>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <button
              type="button"
              onClick={() => setShowHistoryMobile((prev) => !prev)}
              className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs hover:bg-neutral-100 md:hidden"
            >
              {showHistoryMobile ? "Hide history" : "History"}
            </button>
            <button
              type="button"
              onClick={handleNewChat}
              className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs hover:bg-neutral-100"
            >
              New chat
            </button>
            <Link
              href="/profile"
              className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs hover:bg-neutral-100"
            >
              Profile
            </Link>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs hover:bg-neutral-100"
            >
              Log out
            </button>
          </div>
        </div>

        {profile ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-700">
            <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2.5 py-0.5 font-medium">
              {profile.city}
            </span>
            <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2.5 py-0.5 font-medium capitalize">
              {profile.diet}
            </span>
            <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2.5 py-0.5">
              Allergens:{" "}
              {profile.allergens.length > 0
                ? profile.allergens.join(", ")
                : "none"}
            </span>
            <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2.5 py-0.5">
              Budget: ₹{profile.budget}
            </span>
            {!profile.address.trim() ? (
              <Link
                href="/profile"
                className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-amber-800 hover:bg-amber-100"
              >
                Add delivery address
              </Link>
            ) : null}
          </div>
        ) : null}

        {showWelcome ? (
          <div className="flex items-center justify-between gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-700">
            <span>
              Welcome! Genie is personalized to your city and default preferences
              above. Update your diet, allergens, or address in{" "}
              <Link href="/profile" className="font-medium underline">
                Profile
              </Link>{" "}
              anytime.
            </span>
            <button
              type="button"
              onClick={() => setShowWelcome(false)}
              className="text-neutral-500 hover:text-neutral-900"
            >
              Dismiss
            </button>
          </div>
        ) : null}
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 md:grid-cols-[240px_1fr] lg:grid-cols-[240px_1fr_320px]">
        <div
          className={
            showHistoryMobile
              ? "min-h-0 block lg:h-full"
              : "min-h-0 hidden md:block lg:h-full"
          }
        >
          <ChatSidebar
            conversations={conversations}
            activeConversationId={conversationId}
            busy={sending || switchingChat}
            onSelect={(id) => void handleSelectConversation(id)}
            onNewChat={handleNewChat}
            onDelete={(id) => void handleDeleteConversation(id)}
          />
        </div>

        <section className="flex min-h-[65vh] flex-col rounded-xl border border-neutral-200 bg-neutral-50 lg:h-full lg:min-h-0 lg:overflow-hidden">
          <ChatMessages
            messages={messages}
            streaming={sending}
            profile={profile}
            onPickPrompt={(prompt) => void sendMessage(prompt)}
          />

          {error ? (
            <p className="mx-4 mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          ) : null}

          <form
            onSubmit={handleSubmit}
            className="flex shrink-0 gap-2 border-t border-neutral-200 bg-white p-3 rounded-b-xl"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              placeholder='Try "spicy veg under ₹300, no peanuts" or "yes"'
              className="flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
            >
              {sending ? "..." : "Send"}
            </button>
          </form>
        </section>

        <div className="flex min-h-0 flex-col gap-4 md:col-span-2 lg:col-span-1 lg:h-full lg:overflow-y-auto lg:pr-0.5">
          <CartPanel
            cart={cart}
            chatExclusions={chatExclusions}
            maxTotal={maxTotal}
            busy={cartBusy || sending}
            onAdjustQuantity={(dishId, qty) => void handleAdjustQuantity(dishId, qty)}
          />
          {lastOrderId ? <OrderStatusCard orderId={lastOrderId} /> : null}
        </div>
      </div>
    </main>
  );
}
