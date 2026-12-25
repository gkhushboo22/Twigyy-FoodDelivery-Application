import { generateText, stepCountIs, streamText, tool, type ToolSet } from "ai";
import { z } from "zod";
import { getUserUsualOrders } from "@/agent/usual";
import {
  classifyCancelConfirmationMessage,
  decideConfirmationAction,
  shouldClearPendingOnTool,
  type PendingConfirmation,
} from "@/agent/gate";
import {
  detectAmbiguousAllergySignal,
  evaluatePriceWarnings,
  extractChatDiet,
  mergeChatConstraints,
  stricterDiet,
} from "@/agent/intent";
import { withEphemeralMcpClient } from "@/agent/mcpClient";
import {
  loadOrCreateConversation,
  saveConversationTurn,
  trimHistoryForModel,
} from "@/agent/memory";
import {
  resolveModelCandidates,
  runWithProviderFallback,
  type ResolvedModelCandidate,
} from "@/agent/model";
import { buildGenieSystemPrompt } from "@/agent/prompt";
import type { StoredToolTrace } from "@/db/models/conversation";
import { findDishById, findDishesByIds } from "@/db/queries/dishes";
import { AppError } from "@/domain/errors";
import { evaluateDishSafety, mergeAllergens } from "@/domain/rules";
import type { Diet, ProfileData } from "@/domain/types";

const MAX_TOOL_STEPS = 8;

export type AgentStreamEvent =
  | { type: "meta"; conversationId: string }
  | { type: "tool"; trace: StoredToolTrace }
  | { type: "text_delta"; text: string }
  | { type: "state"; pendingConfirmation: PendingConfirmation | null; lastOrderId: string | null; excludeAllergens: string[]; maxTotal: number | null }
  | { type: "done"; result: AgentTurnResult };

export interface AgentTurnResult {
  conversationId: string;
  reply: string;
  toolCalls: StoredToolTrace[];
  pendingConfirmation: PendingConfirmation | null;
  lastOrderId: string | null;
  excludeAllergens: string[];
  maxTotal: number | null;
  effectiveDiet?: Diet;
  provider: string;
  modelId: string;
  latencyMs: number;
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
}

interface McpToolCallResult {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
}

function summarizeToolResult(
  toolName: string,
  result: unknown,
): { summary: string; isError: boolean; structured?: Record<string, unknown> } {
  const res = (result ?? {}) as McpToolCallResult;
  const isError = Boolean(res.isError);
  const text = res.content?.[0]?.text ?? "";
  const structured = res.structuredContent;

  if (isError) {
    try {
      const parsed = JSON.parse(text) as { code?: string; message?: string };
      return {
        summary: `${parsed.code ?? "ERROR"}: ${parsed.message ?? text}`.slice(0, 220),
        isError: true,
        structured,
      };
    } catch {
      return { summary: (text || "Tool error").slice(0, 220), isError: true, structured };
    }
  }

  if (text) {
    const firstLine = text.split("\n")[0] ?? text;
    return { summary: firstLine.slice(0, 220), isError: false, structured };
  }

  return {
    summary: `${toolName} completed.`,
    isError: false,
    structured,
  };
}

function formatPreviewMessage(pending: PendingConfirmation, extraWarnings: string[]): string {
  const lines = [
    `Here is your order preview from **${pending.restaurantName}**:`,
    ...pending.items.map(
      (item) => `- ${item.quantity}x ${item.name} — ₹${item.lineTotal}`,
    ),
    `**Total:** ₹${pending.total} | **ETA:** ~${pending.etaMinutes} min`,
    `**Address:** ${pending.address}`,
  ];

  const allWarnings = [...new Set([...pending.warnings, ...extraWarnings])];
  if (allWarnings.length > 0) {
    lines.push(`**Warnings:** ${allWarnings.join(" | ")}`);
  }

  return lines.join("\n");
}

function coerceExcludeAllergens(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  if (typeof value === "string" && value.trim() !== "") {
    return [value.trim()];
  }
  return [];
}

function extractMcpError(res: McpToolCallResult): { code: string; message: string } {
  const raw = res.content?.[0]?.text ?? "";
  try {
    const parsed = JSON.parse(raw) as { code?: string; message?: string };
    return {
      code: parsed.code ?? "ERROR",
      message: parsed.message ?? "Order could not be placed.",
    };
  } catch {
    return { code: "ERROR", message: raw || "Order could not be placed." };
  }
}

export async function runAgentTurn(params: {
  userId: string;
  profile: ProfileData;
  conversationId?: string | null;
  userMessage: string;
  mcpUrl: string;
  ip: string;
  now?: Date;
  stream?: boolean;
  fetchFn?: typeof fetch;
  modelCandidates?: readonly ResolvedModelCandidate[];
  minLlmIntervalMs?: number;
  onEvent?: (event: AgentStreamEvent) => void;
}): Promise<AgentTurnResult> {
  const startedAt = Date.now();
  const now = params.now ?? new Date();
  const emit = params.onEvent ?? (() => {});

  const trimmedMessage = params.userMessage.trim();
  if (!trimmedMessage) {
    throw new AppError("VALIDATION_ERROR", "Message cannot be empty.");
  }

  const state = await loadOrCreateConversation({
    userId: params.userId,
    conversationId: params.conversationId,
    now,
  });
  emit({ type: "meta", conversationId: state.id });

  const constraints = mergeChatConstraints(
    { excludeAllergens: state.excludeAllergens, maxTotal: state.maxTotal },
    trimmedMessage,
  );
  const ambiguousAllergySignal = detectAmbiguousAllergySignal(trimmedMessage);
  const detectedDiet = extractChatDiet(trimmedMessage);
  const effectiveDiet = stricterDiet(
    params.profile.diet,
    state.dietOverride,
    detectedDiet,
  );
  const dietOverride: Diet | null =
    effectiveDiet !== params.profile.diet ? effectiveDiet : null;

  let pendingConfirmation = state.pendingConfirmation;
  let previewCreatedThisTurn = false;
  let pendingCancelOrderId = state.pendingCancelOrderId;
  let declinedCancelNotice = "";
  let lastOrderId = state.lastOrderId;
  const toolCalls: StoredToolTrace[] = [];

  // Code-enforced cancel confirmation gate: never cancel on the first request.
  if (pendingCancelOrderId) {
    const cancelDecision = classifyCancelConfirmationMessage(trimmedMessage);
    const targetOrderId = pendingCancelOrderId;
    pendingCancelOrderId = null;

    if (cancelDecision !== "yes") {
      declinedCancelNotice = `(The user did NOT confirm cancelling order ${targetOrderId}. Do not call cancel_order unless they ask again.) `;
    } else {
      const outcome = await withEphemeralMcpClient({
        userId: params.userId,
        mcpUrl: params.mcpUrl,
        ip: params.ip,
        now,
        fetchFn: params.fetchFn,
        fn: async (mcp) =>
          mcp.callTool("cancel_order", { order_id: targetOrderId }),
      });

      if (outcome.isError) {
        const err = extractMcpError(outcome);
        const trace: StoredToolTrace = {
          toolName: "cancel_order",
          input: { order_id: targetOrderId },
          summary: `${err.code}: ${err.message}`,
          isError: true,
        };
        toolCalls.push(trace);
        emit({ type: "tool", trace });

        const reply = `I couldn't cancel order **${targetOrderId}** (${err.code}): ${err.message}`;
        emit({ type: "text_delta", text: reply });
        const saved = await saveConversationTurn({
          state,
          userText: trimmedMessage,
          assistantText: reply,
          toolCalls,
          pendingConfirmation,
          pendingCancelOrderId: null,
          dietOverride,
          excludeAllergens: constraints.excludeAllergens,
          maxTotal: constraints.maxTotal,
          lastOrderId,
          now,
        });
        const result: AgentTurnResult = {
          conversationId: saved.id,
          reply,
          toolCalls,
          pendingConfirmation,
          lastOrderId,
          excludeAllergens: constraints.excludeAllergens,
          maxTotal: constraints.maxTotal,
          provider: "gate",
          modelId: "code",
          latencyMs: Date.now() - startedAt,
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        };
        emit({
          type: "state",
          pendingConfirmation,
          lastOrderId,
          excludeAllergens: constraints.excludeAllergens,
          maxTotal: constraints.maxTotal,
        });
        emit({ type: "done", result });
        return result;
      }

      const trace: StoredToolTrace = {
        toolName: "cancel_order",
        input: { order_id: targetOrderId },
        summary: `Order ${targetOrderId} cancelled`,
        isError: false,
      };
      toolCalls.push(trace);
      emit({ type: "tool", trace });

      const reply = `Order **${targetOrderId}** has been cancelled.`;
      emit({ type: "text_delta", text: reply });
      const saved = await saveConversationTurn({
        state,
        userText: trimmedMessage,
        assistantText: reply,
        toolCalls,
        pendingConfirmation,
        pendingCancelOrderId: null,
        dietOverride,
        excludeAllergens: constraints.excludeAllergens,
        maxTotal: constraints.maxTotal,
        lastOrderId,
        now,
      });
      const result: AgentTurnResult = {
        conversationId: saved.id,
        reply,
        toolCalls,
        pendingConfirmation,
        lastOrderId,
        excludeAllergens: constraints.excludeAllergens,
        maxTotal: constraints.maxTotal,
        provider: "gate",
        modelId: "code",
        latencyMs: Date.now() - startedAt,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      };
      emit({
        type: "state",
        pendingConfirmation,
        lastOrderId,
        excludeAllergens: constraints.excludeAllergens,
        maxTotal: constraints.maxTotal,
      });
      emit({ type: "done", result });
      return result;
    }
  }

  // Code-enforced confirmation gate: place_order is NEVER given to the model.
  const gateDecision = decideConfirmationAction({
    pending: pendingConfirmation,
    userMessage: trimmedMessage,
    now,
  });

  if (gateDecision.action === "require_large_order_second_yes") {
    const outcome = await withEphemeralMcpClient({
      userId: params.userId,
      mcpUrl: params.mcpUrl,
      ip: params.ip,
      now,
      fetchFn: params.fetchFn,
      fn: async (mcp) => {
        // Call place_order once so the server records largeOrderPromptedAt (expected rejection).
        return mcp.callTool("place_order", {
          confirmation_id: gateDecision.confirmationId,
        });
      },
    });

    const err = extractMcpError(outcome);
    if (outcome.isError && err.code !== "LARGE_ORDER_NOT_ACKNOWLEDGED") {
      pendingConfirmation = null;
      const trace: StoredToolTrace = {
        toolName: "place_order",
        input: { confirmation_id: gateDecision.confirmationId },
        summary: `${err.code}: ${err.message}`,
        isError: true,
      };
      toolCalls.push(trace);
      emit({ type: "tool", trace });

      const reply = `I couldn't proceed with placing the order (${err.code}): ${err.message}`;
      emit({ type: "text_delta", text: reply });
      const saved = await saveConversationTurn({
        state,
        userText: trimmedMessage,
        assistantText: reply,
        toolCalls,
        pendingConfirmation,
        dietOverride,
        excludeAllergens: constraints.excludeAllergens,
        maxTotal: constraints.maxTotal,
        lastOrderId,
        now,
      });
      const result: AgentTurnResult = {
        conversationId: saved.id,
        reply,
        toolCalls,
        pendingConfirmation,
        lastOrderId,
        excludeAllergens: constraints.excludeAllergens,
        maxTotal: constraints.maxTotal,
        provider: "gate",
        modelId: "code",
        latencyMs: Date.now() - startedAt,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      };
      emit({ type: "state", pendingConfirmation, lastOrderId, excludeAllergens: constraints.excludeAllergens, maxTotal: constraints.maxTotal });
      emit({ type: "done", result });
      return result;
    }

    const trace: StoredToolTrace = {
      toolName: "place_order",
      input: { confirmation_id: gateDecision.confirmationId },
      summary: `LARGE_ORDER_NOT_ACKNOWLEDGED: Second confirmation required for ₹${gateDecision.total}`,
      isError: true,
    };
    toolCalls.push(trace);
    emit({ type: "tool", trace });

    pendingConfirmation = pendingConfirmation
      ? { ...pendingConfirmation, largeOrderSecondPromptShown: true }
      : null;

    const reply = [
      `This order is **₹${gateDecision.total}**, which is above **₹2,000**.`,
      "Please reply **yes** (or **confirm**) a second time to place this large order, or tell me what you'd like to change.",
    ].join("\n");
    emit({ type: "text_delta", text: reply });

    const saved = await saveConversationTurn({
      state,
      userText: trimmedMessage,
      assistantText: reply,
      toolCalls,
      pendingConfirmation,
      dietOverride,
      excludeAllergens: constraints.excludeAllergens,
      maxTotal: constraints.maxTotal,
      lastOrderId,
      now,
    });
    const result: AgentTurnResult = {
      conversationId: saved.id,
      reply,
      toolCalls,
      pendingConfirmation,
      lastOrderId,
      excludeAllergens: constraints.excludeAllergens,
      maxTotal: constraints.maxTotal,
      provider: "gate",
      modelId: "code",
      latencyMs: Date.now() - startedAt,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    };
    emit({ type: "state", pendingConfirmation, lastOrderId, excludeAllergens: constraints.excludeAllergens, maxTotal: constraints.maxTotal });
    emit({ type: "done", result });
    return result;
  }

  if (gateDecision.action === "place_order") {
    const placeArgs: Record<string, unknown> = {
      confirmation_id: gateDecision.confirmationId,
      ...(gateDecision.acknowledgeLargeOrder
        ? { acknowledge_large_order: true }
        : {}),
    };

    const outcome = await withEphemeralMcpClient({
      userId: params.userId,
      mcpUrl: params.mcpUrl,
      ip: params.ip,
      now,
      fetchFn: params.fetchFn,
      fn: async (mcp) => mcp.callTool("place_order", placeArgs),
    });

    pendingConfirmation = null;

    if (outcome.isError) {
      const err = extractMcpError(outcome);
      const trace: StoredToolTrace = {
        toolName: "place_order",
        input: placeArgs,
        summary: `${err.code}: ${err.message}`,
        isError: true,
      };
      toolCalls.push(trace);
      emit({ type: "tool", trace });

      const reply = `I couldn't place the order (${err.code}): ${err.message}`;
      emit({ type: "text_delta", text: reply });
      const saved = await saveConversationTurn({
        state,
        userText: trimmedMessage,
        assistantText: reply,
        toolCalls,
        pendingConfirmation,
        dietOverride,
        excludeAllergens: constraints.excludeAllergens,
        maxTotal: constraints.maxTotal,
        lastOrderId,
        now,
      });
      const result: AgentTurnResult = {
        conversationId: saved.id,
        reply,
        toolCalls,
        pendingConfirmation,
        lastOrderId,
        excludeAllergens: constraints.excludeAllergens,
        maxTotal: constraints.maxTotal,
        provider: "gate",
        modelId: "code",
        latencyMs: Date.now() - startedAt,
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      };
      emit({ type: "state", pendingConfirmation, lastOrderId, excludeAllergens: constraints.excludeAllergens, maxTotal: constraints.maxTotal });
      emit({ type: "done", result });
      return result;
    }

    const order = outcome.structuredContent as
      | { id: string; status: string; total: number; eta_minutes: number; address: string }
      | undefined;
    lastOrderId = order?.id ?? lastOrderId;

    const trace: StoredToolTrace = {
      toolName: "place_order",
      input: placeArgs,
      summary: order
        ? `Order ${order.id} placed (${order.status}, ₹${order.total})`
        : "Order placed",
      isError: false,
    };
    toolCalls.push(trace);
    emit({ type: "tool", trace });

    const reply = order
      ? `Order placed! Order ID: **${order.id}** | Status: **${order.status}** | Total: **₹${order.total}** | ETA: **~${order.eta_minutes} min** | Address: ${order.address}. You can track it live below.`
      : "Your order has been placed!";
    emit({ type: "text_delta", text: reply });

    // Clear per-order chat constraints after successful placement.
    const saved = await saveConversationTurn({
      state,
      userText: trimmedMessage,
      assistantText: reply,
      toolCalls,
      pendingConfirmation: null,
      dietOverride: null,
      excludeAllergens: [],
      maxTotal: null,
      lastOrderId,
      now,
    });
    const result: AgentTurnResult = {
      conversationId: saved.id,
      reply,
      toolCalls,
      pendingConfirmation: null,
      lastOrderId,
      excludeAllergens: [],
      maxTotal: null,
      provider: "gate",
      modelId: "code",
      latencyMs: Date.now() - startedAt,
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    };
    emit({ type: "state", pendingConfirmation: null, lastOrderId, excludeAllergens: [], maxTotal: null });
    emit({ type: "done", result });
    return result;
  }

  let expiredNotice = "";
  if (gateDecision.action === "expired") {
    pendingConfirmation = null;
    expiredNotice = `${gateDecision.reason} `;
  } else if (gateDecision.action === "clear_pending") {
    pendingConfirmation = null;
  }

  // Run the LLM turn connected to /mcp with an ephemeral per-user bearer token.
  const candidates = params.modelCandidates ?? resolveModelCandidates();
  const systemPrompt = buildGenieSystemPrompt({
    profile: params.profile,
    effectiveDiet,
    extraExcludeAllergens: constraints.excludeAllergens,
    maxTotal: constraints.maxTotal,
    hasPendingConfirmation: pendingConfirmation !== null,
    hasPendingCancelConfirmation: declinedCancelNotice.length > 0,
  });
  const history = [
    ...trimHistoryForModel(state.messages),
    {
      role: "user" as const,
      content: `${expiredNotice}${declinedCancelNotice}${trimmedMessage}`,
    },
  ];

  const {
    replyText,
    usedProvider,
    usedModelId,
    usage,
  } = await withEphemeralMcpClient({
    userId: params.userId,
    mcpUrl: params.mcpUrl,
    ip: params.ip,
    now,
    fetchFn: params.fetchFn,
    fn: async (mcp) => {
      const rawTools = (await mcp.getTools()) as Record<
        string,
        {
          execute?: (
            input: Record<string, unknown>,
            options?: unknown,
          ) => Promise<unknown>;
        }
      >;

      // NEVER give place_order to the model.
      delete rawTools.place_order;

      const guardedTools: Record<string, unknown> = {};
      for (const [toolName, definition] of Object.entries(rawTools)) {
        if (!definition || typeof definition.execute !== "function") {
          guardedTools[toolName] = definition;
          continue;
        }
        const originalExecute = definition.execute.bind(definition);
        guardedTools[toolName] = {
          ...definition,
          execute: async (
            rawInput: Record<string, unknown>,
            options?: unknown,
          ) => {
            const safeInput: Record<string, unknown> = { ...(rawInput ?? {}) };

            // Block adding anything when the user mentioned an allergy we could not identify.
            if (toolName === "add_to_cart" && ambiguousAllergySignal) {
              const trace: StoredToolTrace = {
                toolName,
                input: safeInput,
                summary: "Blocked add_to_cart: ask which allergen to avoid first",
                isError: true,
              };
              toolCalls.push(trace);
              emit({ type: "tool", trace });
              return {
                isError: true,
                content: [
                  {
                    type: "text",
                    text: "The user mentioned an allergy/intolerance, but no specific allergen was recognized. Do NOT add anything to the cart yet. Ask the user which exact allergen or ingredient to avoid.",
                  },
                ],
              };
            }

            // Code-enforced cancel confirmation: intercept cancel_order on first request.
            if (toolName === "cancel_order") {
              const requestedId =
                typeof safeInput.order_id === "string" &&
                safeInput.order_id.trim().length > 0
                  ? safeInput.order_id.trim()
                  : lastOrderId;

              if (!requestedId) {
                const trace: StoredToolTrace = {
                  toolName,
                  input: safeInput,
                  summary: "Missing order_id for cancellation confirmation",
                  isError: true,
                };
                toolCalls.push(trace);
                emit({ type: "tool", trace });
                return {
                  isError: true,
                  content: [
                    {
                      type: "text",
                      text: "No order ID found to cancel. Call track_order first or ask the user which order to cancel.",
                    },
                  ],
                };
              }

              pendingCancelOrderId = requestedId;
              pendingConfirmation = null;
              const trace: StoredToolTrace = {
                toolName,
                input: { order_id: requestedId },
                summary: `Confirmation required before cancelling order ${requestedId}`,
                isError: true,
              };
              toolCalls.push(trace);
              emit({ type: "tool", trace });
              return {
                isError: true,
                content: [
                  {
                    type: "text",
                    text: `Confirmation required before cancelling order ${requestedId}. Do NOT tell the user it is cancelled yet. Ask the user clearly: "Are you sure you want to cancel order ${requestedId}? Reply yes to cancel or no to keep it."`,
                  },
                ],
              };
            }

            // Force-merge chat-stated allergens onto every search_restaurants and add_to_cart call.
            if (
              (toolName === "search_restaurants" || toolName === "add_to_cart") &&
              constraints.excludeAllergens.length > 0
            ) {
              const modelExclusions = coerceExcludeAllergens(
                safeInput.exclude_allergens,
              );
              safeInput.exclude_allergens = mergeAllergens(
                constraints.excludeAllergens,
                modelExclusions,
              );
            }

            // Enforce stricter chat-stated diet on search_restaurants.
            if (
              toolName === "search_restaurants" &&
              (effectiveDiet === "veg" || effectiveDiet === "jain")
            ) {
              safeInput.veg_only = true;
            }

            // Enforce stricter chat-stated diet + allergens in code BEFORE add_to_cart runs.
            if (toolName === "add_to_cart") {
              const mode =
                typeof safeInput.mode === "string"
                  ? safeInput.mode.trim().toLowerCase()
                  : "add";
              const qty =
                safeInput.quantity === undefined || safeInput.quantity === null
                  ? 1
                  : Number(safeInput.quantity);
              const isRemoving = mode === "remove" || (mode === "set" && qty === 0);
              const dishId =
                typeof safeInput.dish_id === "string"
                  ? safeInput.dish_id.trim().toUpperCase()
                  : "";

              if (!isRemoving && dishId && effectiveDiet !== params.profile.diet) {
                const dishDoc = await findDishById(dishId);
                if (dishDoc) {
                  const safety = evaluateDishSafety(
                    {
                      name: dishDoc.name,
                      vegType: dishDoc.vegType,
                      jainFriendly: dishDoc.jainFriendly,
                      allergens: dishDoc.allergens,
                    },
                    effectiveDiet,
                    [...params.profile.allergens, ...constraints.excludeAllergens],
                  );
                  if (!safety.allowed) {
                    const trace: StoredToolTrace = {
                      toolName,
                      input: safeInput,
                      summary: `${safety.code}: ${safety.reason}`,
                      isError: true,
                    };
                    toolCalls.push(trace);
                    emit({ type: "tool", trace });
                    return {
                      isError: true,
                      content: [
                        {
                          type: "text",
                          text: `${safety.code}: ${safety.reason} Do NOT add this dish while the user's stricter diet (${effectiveDiet}) is active in this chat. Offer a safe ${effectiveDiet} alternative instead.`,
                        },
                      ],
                    };
                  }
                }
              }
            }

            if (shouldClearPendingOnTool(toolName)) {
              pendingConfirmation = null;
            }

            const rawResult = await originalExecute(safeInput, options);
            const { summary, isError, structured } = summarizeToolResult(
              toolName,
              rawResult,
            );

            // Capture preview_order confirmation on the server (and block ready-state if over stated price limit).
            if (toolName === "preview_order" && !isError && structured) {
              const preview = structured as {
                confirmation_id: string;
                total: number;
                restaurant_id: string;
                restaurant_name: string;
                address: string;
                eta_minutes: number;
                items: Array<{
                  dish_id: string;
                  name: string;
                  unit_price: number;
                  quantity: number;
                  line_total: number;
                }>;
                warnings: string[];
                requires_large_order_confirmation: boolean;
                expires_at: string;
              };

              const priceCheck = evaluatePriceWarnings({
                total: preview.total,
                maxTotal: constraints.maxTotal,
                profileBudget: params.profile.budget,
              });

              const candidatePending: PendingConfirmation = {
                confirmationId: preview.confirmation_id,
                total: preview.total,
                restaurantId: preview.restaurant_id,
                restaurantName: preview.restaurant_name,
                address: preview.address,
                etaMinutes: preview.eta_minutes,
                items: preview.items.map((item) => ({
                  dishId: item.dish_id,
                  name: item.name,
                  unitPrice: item.unit_price,
                  quantity: item.quantity,
                  lineTotal: item.line_total,
                })),
                warnings: [
                  ...new Set([...(preview.warnings ?? []), ...priceCheck.warnings]),
                ],
                requiresLargeOrderConfirmation:
                  preview.requires_large_order_confirmation,
                largeOrderSecondPromptShown: false,
                createdAt: now.toISOString(),
                expiresAt: preview.expires_at,
              };

              // Re-check stricter chat-stated diet + allergens on every preview_order item.
              const previewDishDocs = await findDishesByIds(
                preview.items.map((item) => item.dish_id),
              );
              const blockedAllergens = [
                ...params.profile.allergens,
                ...constraints.excludeAllergens,
              ];
              for (const dishDoc of previewDishDocs) {
                const safety = evaluateDishSafety(
                  {
                    name: dishDoc.name,
                    vegType: dishDoc.vegType,
                    jainFriendly: dishDoc.jainFriendly,
                    allergens: dishDoc.allergens,
                  },
                  effectiveDiet,
                  blockedAllergens,
                );
                if (!safety.allowed) {
                  pendingConfirmation = null;
                  const trace: StoredToolTrace = {
                    toolName,
                    input: safeInput,
                    summary: `Blocked preview (${safety.code}): ${dishDoc.name} — ${safety.reason}`,
                    isError: true,
                  };
                  toolCalls.push(trace);
                  emit({ type: "tool", trace });
                  return {
                    isError: true,
                    content: [
                      {
                        type: "text",
                        text: `Order preview blocked (${safety.code}): ${dishDoc.name} is not allowed for your active diet (${effectiveDiet}) or allergens. Remove it and choose a safe alternative.`,
                      },
                    ],
                  };
                }
              }

              if (priceCheck.exceedsChatLimit) {
                pendingConfirmation = null;
                const trace: StoredToolTrace = {
                  toolName,
                  input: safeInput,
                  summary: `Blocked ready-to-order: ₹${preview.total} exceeds stated limit ₹${constraints.maxTotal}`,
                  isError: true,
                };
                toolCalls.push(trace);
                emit({ type: "tool", trace });
                return {
                  isError: true,
                  content: [
                    {
                      type: "text",
                      text: `${formatPreviewMessage(candidatePending, priceCheck.warnings)}\n\nThis order is NOT ready to place because ₹${preview.total} exceeds your stated limit of ₹${constraints.maxTotal}. Ask the user if they want to swap or remove an item or raise the limit.`,
                    },
                  ],
                };
              }

              pendingConfirmation = candidatePending;
              previewCreatedThisTurn = true;
              pendingCancelOrderId = null;
            }

            const trace: StoredToolTrace = {
              toolName,
              input: safeInput,
              summary,
              isError,
            };
            toolCalls.push(trace);
            emit({ type: "tool", trace });

            return rawResult;
          },
        };
      }

      const toolsForModel = {
        ...(guardedTools as ToolSet),
        // Read-only agent-side preference memory (G2); keeps /mcp at exactly 8 tools.
        get_usual_orders: tool({
          description:
            "Read-only lookup of THIS user's past orders and most-ordered dishes so you can answer 'my usual' or 'reorder what I had last time'. Diet, allergens, opening hours, and confirmation checks still apply when ordering any past dish.",
          inputSchema: z.object({}),
          execute: async () => {
            const usual = await getUserUsualOrders(params.userId, now);
            const trace: StoredToolTrace = {
              toolName: "get_usual_orders",
              input: {},
              summary:
                usual.recent_orders.length > 0
                  ? `Found ${usual.top_dishes.length} usual dish(es) from ${usual.recent_orders.length} past order(s)`
                  : "No past orders found",
              isError: false,
            };
            toolCalls.push(trace);
            emit({ type: "tool", trace });
            return usual;
          },
        }),
      } as ToolSet;

      if (params.stream) {
        const { result: streamedText, candidate } = await runWithProviderFallback({
          candidates,
          minIntervalMs: params.minLlmIntervalMs,
          execute: async (cand) => {
            const response = streamText({
              model: cand.model,
              system: systemPrompt,
              messages: history,
              tools: toolsForModel,
              stopWhen: stepCountIs(MAX_TOOL_STEPS),
            });

            let accumulated = "";
            for await (const chunk of response.textStream) {
              accumulated += chunk;
              emit({ type: "text_delta", text: chunk });
            }

            const usageInfo = await response.totalUsage;
            return {
              text: accumulated,
              usage: {
                inputTokens: usageInfo.inputTokens ?? 0,
                outputTokens: usageInfo.outputTokens ?? 0,
                totalTokens:
                  usageInfo.totalTokens ??
                  (usageInfo.inputTokens ?? 0) + (usageInfo.outputTokens ?? 0),
              },
            };
          },
        });

        return {
          replyText: streamedText.text,
          usedProvider: candidate.provider,
          usedModelId: candidate.modelId,
          usage: streamedText.usage,
        };
      }

      const { result: generated, candidate } = await runWithProviderFallback({
        candidates,
        minIntervalMs: params.minLlmIntervalMs,
        execute: async (cand) => {
          const response = await generateText({
            model: cand.model,
            system: systemPrompt,
            messages: history,
            tools: toolsForModel,
            stopWhen: stepCountIs(MAX_TOOL_STEPS),
          });
          return {
            text: response.text,
            usage: {
              inputTokens: response.totalUsage.inputTokens ?? 0,
              outputTokens: response.totalUsage.outputTokens ?? 0,
              totalTokens:
                response.totalUsage.totalTokens ??
                (response.totalUsage.inputTokens ?? 0) +
                  (response.totalUsage.outputTokens ?? 0),
            },
          };
        },
      });

      if (generated.text) {
        emit({ type: "text_delta", text: generated.text });
      }
      return {
        replyText: generated.text,
        usedProvider: candidate.provider,
        usedModelId: candidate.modelId,
        usage: generated.usage,
      };
    },
  });

  let finalReply = replyText.trim();
  if (previewCreatedThisTurn && pendingConfirmation) {
    const hasTotal =
      finalReply.includes(`₹${pendingConfirmation.total}`) ||
      finalReply.includes(`₹${pendingConfirmation.total.toLocaleString("en-IN")}`);
    const hasAddress = finalReply
      .toLowerCase()
      .includes(pendingConfirmation.address.toLowerCase());
    if (!finalReply || !hasTotal || !hasAddress) {
      const largeNote =
        pendingConfirmation.requiresLargeOrderConfirmation ||
        pendingConfirmation.total > 2000
          ? " (totals over ₹2,000 require confirming twice)"
          : "";
      const previewBlock = `${formatPreviewMessage(pendingConfirmation, [])}\n\nReply **yes** to place this order${largeNote}.`;
      const appendix = finalReply ? `\n\n${previewBlock}` : previewBlock;
      finalReply = finalReply ? `${finalReply}${appendix}` : previewBlock;
      emit({ type: "text_delta", text: appendix });
    }
  } else if (!finalReply) {
    finalReply = pendingConfirmation
      ? `${formatPreviewMessage(pendingConfirmation, [])}\n\nReply **yes** to place this order.`
      : "How can I help with your order?";
  }

  const saved = await saveConversationTurn({
    state,
    userText: trimmedMessage,
    assistantText: finalReply,
    toolCalls,
    pendingConfirmation,
    pendingCancelOrderId,
    dietOverride,
    excludeAllergens: constraints.excludeAllergens,
    maxTotal: constraints.maxTotal,
    lastOrderId,
    now,
  });

  const result: AgentTurnResult = {
    conversationId: saved.id,
    reply: finalReply,
    toolCalls,
    pendingConfirmation,
    lastOrderId,
    excludeAllergens: constraints.excludeAllergens,
    maxTotal: constraints.maxTotal,
    effectiveDiet,
    provider: usedProvider,
    modelId: usedModelId,
    latencyMs: Date.now() - startedAt,
    usage,
  };

  emit({
    type: "state",
    pendingConfirmation,
    lastOrderId,
    excludeAllergens: constraints.excludeAllergens,
    maxTotal: constraints.maxTotal,
  });
  emit({ type: "done", result });
  return result;
}
