"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ToolTrace, type ToolTraceItem } from "@/components/ToolTrace";

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[12px] text-neutral-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

export interface UiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls?: ToolTraceItem[];
}

export interface ChatProfileSummary {
  diet: string;
  allergens: string[];
  budget: number;
  city: string;
  address: string;
}

function buildStarterPrompts(profile: ChatProfileSummary | null): string[] {
  if (!profile) {
    return [
      "Order something spicy under ₹300 in 30 minutes",
      "Show me South Indian dishes",
      "Something nice",
    ];
  }

  const dietLabel =
    profile.diet === "jain"
      ? "Jain"
      : profile.diet === "veg"
        ? "veg"
        : profile.diet === "eggetarian"
          ? "eggetarian"
          : "high-rated";

  const budgetCap = Math.max(150, Math.min(profile.budget, 400));
  const allergenClause =
    profile.allergens.length > 0
      ? `, no ${profile.allergens[0]}`
      : "";

  return [
    `Order something spicy ${dietLabel} under ₹${budgetCap} in 30 minutes${allergenClause}`,
    `Show me ${dietLabel} options in ${profile.city}`,
    "Something nice",
  ];
}

export function ChatMessages({
  messages,
  streaming,
  profile,
  onPickPrompt,
}: {
  messages: UiChatMessage[];
  streaming: boolean;
  profile: ChatProfileSummary | null;
  onPickPrompt: (prompt: string) => void;
}) {
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, streaming]);

  if (messages.length === 0) {
    const starterPrompts = buildStarterPrompts(profile);
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-12 text-center">
        <div>
          <h2 className="text-lg font-semibold text-neutral-900">
            Ask Genie what you&apos;re craving
          </h2>
          <p className="mt-1 text-sm text-neutral-500">
            {profile
              ? `Personalized for ${profile.city} (${profile.diet}${profile.allergens.length > 0 ? `, avoiding ${profile.allergens.join(", ")}` : ""}). Enforced in code on every step.`
              : "Your diet and allergies are enforced automatically in code on every step."}
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          {starterPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => onPickPrompt(prompt)}
              className="rounded-full border border-neutral-300 bg-white px-3 py-1.5 text-xs text-neutral-700 hover:bg-neutral-100"
            >
              {prompt}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
      {messages.map((message) => (
        <div
          key={message.id}
          className={
            message.role === "user"
              ? "ml-auto max-w-[85%] rounded-2xl bg-neutral-900 px-4 py-2.5 text-sm text-white"
              : "mr-auto w-full max-w-[92%] rounded-2xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-900"
          }
        >
          {message.role === "assistant" &&
          message.toolCalls &&
          message.toolCalls.length > 0 ? (
            <ToolTrace calls={message.toolCalls} />
          ) : null}
          <div className="whitespace-pre-wrap leading-relaxed">
            {message.content
              ? renderInlineMarkdown(message.content)
              : streaming
                ? "Thinking..."
                : ""}
          </div>
        </div>
      ))}
      <div ref={endRef} />
    </div>
  );
}
