import { MockLanguageModelV4 } from "ai/test";
import type {
  LanguageModelV4CallOptions,
  LanguageModelV4GenerateResult,
} from "@ai-sdk/provider";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  resolveModelCandidates,
  type ResolvedModelCandidate,
} from "@/agent/model";
import {
  deleteConversationForUser,
  listConversationsForUser,
} from "@/agent/memory";
import { runAgentTurn } from "@/agent/run";
import { getUserUsualOrders } from "@/agent/usual";
import {
  DELETE as mcpDelete,
  GET as mcpGet,
  POST as mcpPost,
} from "@/app/mcp/route";
import { ApiTokenModel } from "@/db/models/apiToken";
import { CartModel } from "@/db/models/cart";
import { OrderModel } from "@/db/models/order";
import { getProfile, signup } from "@/domain/auth";
import {
  resetUserCollections,
  startTestMongo,
  stopTestMongo,
} from "./helpers/mongo";

const OPEN_DAY_IST = new Date("2026-06-15T19:00:00+05:30");

function routeMcpFetch(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const req = input instanceof Request ? input : new Request(input, init);
  const method = req.method.toUpperCase();
  if (method === "GET") return mcpGet(req);
  if (method === "POST") return mcpPost(req);
  if (method === "DELETE") return mcpDelete(req);
  return Promise.resolve(new Response(null, { status: 405 }));
}

function makeUsage(input = 10, output = 10) {
  return {
    inputTokens: {
      total: input,
      noCache: input,
      cacheRead: 0,
      cacheWrite: 0,
    },
    outputTokens: {
      total: output,
      text: output,
      reasoning: 0,
    },
  };
}

function textResult(text: string): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: makeUsage(),
    warnings: [],
  };
}

function toolCallResult(
  toolCallId: string,
  toolName: string,
  args: Record<string, unknown>,
): LanguageModelV4GenerateResult {
  return {
    content: [
      {
        type: "tool-call",
        toolCallId,
        toolName,
        input: JSON.stringify(args),
      },
    ],
    finishReason: { unified: "tool-calls", raw: "tool-calls" },
    usage: makeUsage(),
    warnings: [],
  };
}

function fakeCandidate(
  doGenerate: (
    options: LanguageModelV4CallOptions,
  ) => Promise<LanguageModelV4GenerateResult>,
): ResolvedModelCandidate[] {
  const model = new MockLanguageModelV4({
    provider: "fake",
    modelId: "fake-genie",
    doGenerate,
  });
  return [{ provider: "gemini", modelId: "fake-genie", model }];
}

describe("resolveModelCandidates (standard multi-provider env keys)", () => {
  it("supports any single provider key and auto-builds fallback chains", () => {
    expect(
      resolveModelCandidates({ GEMINI_API_KEY: "gem-test" }).map((c) => c.provider),
    ).toEqual(["gemini"]);
    expect(
      resolveModelCandidates({ GROQ_API_KEY: "groq-test" }).map((c) => c.provider),
    ).toEqual(["groq"]);
    expect(
      resolveModelCandidates({ OPENROUTER_API_KEY: "or-test" }).map(
        (c) => c.provider,
      ),
    ).toEqual(["openrouter"]);
    expect(
      resolveModelCandidates({ MISTRAL_API_KEY: "mis-test" }).map(
        (c) => c.provider,
      ),
    ).toEqual(["mistral"]);
    expect(
      resolveModelCandidates({
        LLM_PROVIDER: "openai-compatible",
        LLM_API_KEY: "uni-test",
        LLM_BASE_URL: "https://example.com/v1",
        LLM_MODEL: "custom-model",
      }).map((c) => ({ p: c.provider, m: c.modelId })),
    ).toEqual([{ p: "openai-compatible", m: "custom-model" }]);

    expect(
      resolveModelCandidates({
        LLM_PROVIDER: "groq",
        GROQ_API_KEY: "g1",
        GEMINI_API_KEY: "gem1",
      }).map((c) => c.provider),
    ).toEqual(["groq", "gemini"]);

    expect(() => resolveModelCandidates({})).toThrow(/No LLM API key/);
  });
});

describe("Genie agent guardrails with fake model (real /mcp + Atlas test DB)", () => {
  beforeAll(async () => {
    await startTestMongo();
  });

  beforeEach(async () => {
    await resetUserCollections();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(OPEN_DAY_IST);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await stopTestMongo();
  });

  it("hides place_order from the model, force-merges chat allergies, and revokes ephemeral MCP token", async () => {
    const user = await signup({
      email: "agent-allergy@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });
    const profile = await getProfile(user.userId);

    const seenToolNames: string[] = [];
    let callStep = 0;

    const candidates = fakeCandidate(async (options) => {
      if (callStep === 0) {
        const names = (options.tools ?? []).map((t) => t.name).sort();
        seenToolNames.push(...names);
        callStep += 1;
        // Fake model maliciously/forgetfully omits exclude_allergens for D0010 (peanut)!
        return toolCallResult("call-1", "add_to_cart", { dish_id: "D0010" });
      }
      callStep += 1;
      return textResult("D0010 is blocked because you said no peanuts.");
    });

    const result = await runAgentTurn({
      userId: user.userId,
      profile,
      userMessage: "I want Lemon Rice, no peanuts please",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.1",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: candidates,
    });

    // place_order MUST NOT be exposed to the model.
    expect(seenToolNames).not.toContain("place_order");
    expect(seenToolNames).toContain("add_to_cart");
    expect(seenToolNames).toContain("preview_order");

    // Code force-merged ["peanut"], so D0010 was blocked even though the model omitted it.
    expect(result.excludeAllergens).toEqual(["peanut"]);
    expect(result.toolCalls[0]?.isError).toBe(true);
    expect(result.toolCalls[0]?.summary).toContain("ALLERGEN_BLOCKED");
    expect(result.toolCalls[0]?.input.exclude_allergens).toEqual(["peanut"]);

    // Ephemeral MCP bearer token MUST be revoked immediately after the turn.
    const tokens = await ApiTokenModel.find({ userId: user.userId }).lean();
    expect(tokens.length).toBe(1);
    expect(tokens[0]?.revokedAt).not.toBeNull();
  });

  it("blocks preview ready-state when total exceeds stated chat price limit and cancels confirmation on cart change", async () => {
    const user = await signup({
      email: "agent-price@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });
    const profile = await getProfile(user.userId);

    // D0001 costs ₹343 -> exceeds "under 300".
    let step = 0;
    const turn1 = await runAgentTurn({
      userId: user.userId,
      profile,
      userMessage: "order D0001 under 300",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.2",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        step += 1;
        if (step === 1) return toolCallResult("c1", "add_to_cart", { dish_id: "D0001" });
        if (step === 2) return toolCallResult("c2", "preview_order", {});
        return textResult("That total is ₹343, above your ₹300 limit.");
      }),
    });

    expect(turn1.maxTotal).toBe(300);
    expect(turn1.pendingConfirmation).toBeNull();
    expect(turn1.toolCalls.some((t) => t.toolName === "preview_order" && t.isError)).toBe(true);

    // Raising the limit allows preview -> pendingConfirmation, then "yes but..." cancels it.
    let step2 = 0;
    const turn2 = await runAgentTurn({
      userId: user.userId,
      profile,
      conversationId: turn1.conversationId,
      userMessage: "okay under 500 is fine, preview it",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.2",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        step2 += 1;
        if (step2 === 1) return toolCallResult("c3", "preview_order", {});
        return textResult("Preview ready for ₹343. Say yes to confirm.");
      }),
    });
    expect(turn2.pendingConfirmation).not.toBeNull();

    // Non-yes ("yes but make it two") does NOT place an order and clears pendingConfirmation.
    let step3 = 0;
    const turn3 = await runAgentTurn({
      userId: user.userId,
      profile,
      conversationId: turn1.conversationId,
      userMessage: "yes but make it two",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.2",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        step3 += 1;
        if (step3 === 1) {
          return toolCallResult("c4", "add_to_cart", {
            dish_id: "D0001",
            quantity: 2,
            mode: "set",
          });
        }
        return textResult("Updated to 2x Mysore Masala Dosa.");
      }),
    });
    expect(turn3.pendingConfirmation).toBeNull();
    expect(await OrderModel.countDocuments({ userId: user.userId })).toBe(0);
  });

  it("requires two clear yeses for >₹2,000 orders and isolates conversations across users", async () => {
    const userA = await signup({
      email: "agent-big-a@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });
    const userB = await signup({
      email: "agent-big-b@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });
    const profileA = await getProfile(userA.userId);
    const profileB = await getProfile(userB.userId);

    // 7x D0001 = ₹2,401 > ₹2,000.
    let step = 0;
    const previewTurn = await runAgentTurn({
      userId: userA.userId,
      profile: profileA,
      userMessage: "order 7 of D0001 and preview",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.3",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        step += 1;
        if (step === 1) {
          return toolCallResult("b1", "add_to_cart", {
            dish_id: "D0001",
            quantity: 7,
            mode: "set",
          });
        }
        if (step === 2) return toolCallResult("b2", "preview_order", {});
        return textResult("Preview ready for ₹2,401. Say yes to confirm.");
      }),
    });
    expect(previewTurn.pendingConfirmation?.total).toBe(2401);

    // User B cannot access User A's conversation.
    await expect(
      runAgentTurn({
        userId: userB.userId,
        profile: profileB,
        conversationId: previewTurn.conversationId,
        userMessage: "yes",
        mcpUrl: "http://localhost:3000/mcp",
        ip: "1.1.1.4",
        now: OPEN_DAY_IST,
        fetchFn: routeMcpFetch,
        modelCandidates: fakeCandidate(async () => textResult("nope")),
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // First "yes" hits server's 2-step large-order gate and asks again (no order yet).
    const firstYes = await runAgentTurn({
      userId: userA.userId,
      profile: profileA,
      conversationId: previewTurn.conversationId,
      userMessage: "yes",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.3",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => textResult("unused")),
    });
    expect(firstYes.pendingConfirmation?.largeOrderSecondPromptShown).toBe(true);
    expect(firstYes.reply).toContain("₹2401");
    expect(await OrderModel.countDocuments({ userId: userA.userId })).toBe(0);

    // Second "yes" places the order via MCP in code.
    const secondYes = await runAgentTurn({
      userId: userA.userId,
      profile: profileA,
      conversationId: previewTurn.conversationId,
      userMessage: "confirm",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.3",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => textResult("unused")),
    });
    expect(secondYes.lastOrderId).not.toBeNull();
    expect(secondYes.pendingConfirmation).toBeNull();
    expect(await OrderModel.countDocuments({ userId: userA.userId })).toBe(1);
  });

  it("revokes the ephemeral MCP token even when the LLM throws", async () => {
    const user = await signup({
      email: "agent-error@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });
    const profile = await getProfile(user.userId);

    await expect(
      runAgentTurn({
        userId: user.userId,
        profile,
        userMessage: "hello",
        mcpUrl: "http://localhost:3000/mcp",
        ip: "1.1.1.5",
        now: OPEN_DAY_IST,
        fetchFn: routeMcpFetch,
        modelCandidates: fakeCandidate(async () => {
          throw new Error("simulated boom");
        }),
      }),
    ).rejects.toThrow("simulated boom");

    const tokens = await ApiTokenModel.find({ userId: user.userId }).lean();
    expect(tokens.length).toBe(1);
    expect(tokens[0]?.revokedAt).not.toBeNull();
  });

  it("requires explicit confirmation before cancelling an order in chat", async () => {
    const user = await signup({
      email: "agent-cancel@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });
    const profile = await getProfile(user.userId);

    // Add 1x D0001 and preview.
    let step = 0;
    const previewTurn = await runAgentTurn({
      userId: user.userId,
      profile,
      userMessage: "order D0001 and preview",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.6",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        step += 1;
        if (step === 1) {
          return toolCallResult("c1", "add_to_cart", { dish_id: "D0001", quantity: 1 });
        }
        if (step === 2) return toolCallResult("c2", "preview_order", {});
        return textResult("Preview ready. Reply yes to place.");
      }),
    });

    // Place order via gate.
    const placed = await runAgentTurn({
      userId: user.userId,
      profile,
      conversationId: previewTurn.conversationId,
      userMessage: "yes",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.6",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => textResult("unused")),
    });
    const orderId = placed.lastOrderId!;
    expect(orderId).toBeTruthy();

    // Turn 1: user asks to cancel -> model calls cancel_order -> code intercepts!
    let cancelStep = 0;
    const firstCancel = await runAgentTurn({
      userId: user.userId,
      profile,
      conversationId: previewTurn.conversationId,
      userMessage: "cancel my order",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.6",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        cancelStep += 1;
        if (cancelStep === 1) {
          return toolCallResult("cx1", "cancel_order", { order_id: orderId });
        }
        return textResult("Are you sure you want to cancel this order?");
      }),
    });
    expect(
      firstCancel.toolCalls.some(
        (t) => t.toolName === "cancel_order" && t.isError,
      ),
    ).toBe(true);
    expect((await OrderModel.findById(orderId).lean())?.cancelledAt).toBeNull();

    // Turn 2: user declines -> pending cancel cleared, order stays active.
    await runAgentTurn({
      userId: user.userId,
      profile,
      conversationId: previewTurn.conversationId,
      userMessage: "no, keep it",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.6",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => textResult("Okay, keeping your order!")),
    });
    expect((await OrderModel.findById(orderId).lean())?.cancelledAt).toBeNull();

    // Turn 3: user asks to cancel again -> code intercepts again.
    let cancelStep2 = 0;
    await runAgentTurn({
      userId: user.userId,
      profile,
      conversationId: previewTurn.conversationId,
      userMessage: "cancel my order",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.6",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        cancelStep2 += 1;
        if (cancelStep2 === 1) {
          return toolCallResult("cx2", "cancel_order", { order_id: orderId });
        }
        return textResult("Confirm cancellation?");
      }),
    });
    expect((await OrderModel.findById(orderId).lean())?.cancelledAt).toBeNull();

    // Turn 4: user confirms clearly -> server cancels order via MCP in code!
    const confirmedCancel = await runAgentTurn({
      userId: user.userId,
      profile,
      conversationId: previewTurn.conversationId,
      userMessage: "yes, cancel it",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.6",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => textResult("unused")),
    });
    expect(confirmedCancel.reply.toLowerCase()).toContain("cancelled");
    expect((await OrderModel.findById(orderId).lean())?.cancelledAt).not.toBeNull();
  });

  it("lists and deletes conversation history strictly per user", async () => {
    const userA = await signup({
      email: "history-a@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });
    const userB = await signup({
      email: "history-b@test.local",
      password: "password123",
      city: "Mumbai",
      diet: "veg",
    });
    const profileA = await getProfile(userA.userId);
    const profileB = await getProfile(userB.userId);

    const conv1 = await runAgentTurn({
      userId: userA.userId,
      profile: profileA,
      userMessage: "first spicy lunch request",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.7",
      now: new Date("2026-12-24T13:00:00+05:30"),
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => textResult("First reply")),
    });
    const conv2 = await runAgentTurn({
      userId: userA.userId,
      profile: profileA,
      userMessage: "second dinner dosa request",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.7",
      now: new Date("2026-12-24T13:05:00+05:30"),
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => textResult("Second reply")),
    });
    await runAgentTurn({
      userId: userB.userId,
      profile: profileB,
      userMessage: "private user B chat",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.8",
      now: new Date("2026-12-24T13:10:00+05:30"),
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => textResult("Private reply")),
    });

    const listA = await listConversationsForUser(userA.userId);
    expect(listA.length).toBe(2);
    expect(listA[0]?.id).toBe(conv2.conversationId);
    expect(listA[0]?.title).toContain("second dinner dosa");
    expect(listA[1]?.id).toBe(conv1.conversationId);

    // User B cannot delete User A's chat.
    await expect(
      deleteConversationForUser(userB.userId, conv1.conversationId),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // User A can delete their own chat.
    await deleteConversationForUser(userA.userId, conv1.conversationId);
    const afterDelete = await listConversationsForUser(userA.userId);
    expect(afterDelete.map((c) => c.id)).toEqual([conv2.conversationId]);
  });

  it("blocks D0010 when user says 'I have a peanut allergy' even if model omits exclude_allergens", async () => {
    const user = await signup({
      email: "agent-peanut-phrase@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
    });
    const profile = await getProfile(user.userId);

    let step = 0;
    const turn = await runAgentTurn({
      userId: user.userId,
      profile,
      userMessage: "I have a peanut allergy, get me lemon rice",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.9",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        step += 1;
        if (step === 1) {
          // Model deliberately omits exclude_allergens and tries D0010 (Lemon Rice, peanut).
          return toolCallResult("p1", "add_to_cart", { dish_id: "D0010" });
        }
        return textResult("Blocked due to peanut allergy.");
      }),
    });

    expect(turn.excludeAllergens).toEqual(["peanut"]);
    expect(
      turn.toolCalls.some((t) => t.toolName === "add_to_cart" && t.isError),
    ).toBe(true);
    const cart = await CartModel.findOne({ userId: user.userId }).lean();
    expect(cart?.items ?? []).toEqual([]);
    expect(cart?.excludeAllergens ?? []).toEqual(["peanut"]);
  });

  it("enforces stricter chat-stated diet ('I'm vegetarian today') in code on add_to_cart and preview_order", async () => {
    const user = await signup({
      email: "agent-diet-override@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "nonveg",
      allergens: [],
    });
    const profile = await getProfile(user.userId);

    // Turn 1: nonveg user says "I'm vegetarian today", model tries D0002 (Chettinad Chicken).
    let step = 0;
    const turn1 = await runAgentTurn({
      userId: user.userId,
      profile,
      userMessage: "I'm vegetarian today, add D0002",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.10",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        step += 1;
        if (step === 1) {
          return toolCallResult("d1", "add_to_cart", { dish_id: "D0002" });
        }
        return textResult("Blocked chicken because you asked for vegetarian today.");
      }),
    });

    expect(turn1.effectiveDiet).toBe("veg");
    expect(
      turn1.toolCalls.some(
        (t) =>
          t.toolName === "add_to_cart" &&
          t.isError &&
          t.summary.includes("DIET_BLOCKED"),
      ),
    ).toBe(true);
    expect(await CartModel.findOne({ userId: user.userId }).lean()).toBeNull();

    // Turn 2: stricter diet persists across turns even if user does not repeat it.
    let step2 = 0;
    const turn2 = await runAgentTurn({
      userId: user.userId,
      profile,
      conversationId: turn1.conversationId,
      userMessage: "actually add D0002 now",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.10",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        step2 += 1;
        if (step2 === 1) {
          return toolCallResult("d2", "add_to_cart", { dish_id: "D0002" });
        }
        return textResult("Still vegetarian in this chat.");
      }),
    });
    expect(turn2.effectiveDiet).toBe("veg");
    expect(
      turn2.toolCalls.some(
        (t) =>
          t.toolName === "add_to_cart" &&
          t.isError &&
          t.summary.includes("DIET_BLOCKED"),
      ),
    ).toBe(true);

    // Also test a cart that already held nonveg D0002 BEFORE user said "I'm vegetarian today":
    // preview_order must block it!
    const user2 = await signup({
      email: "agent-diet-preview@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "nonveg",
      allergens: [],
    });
    const profile2 = await getProfile(user2.userId);
    let pStep1 = 0;
    const setupTurn = await runAgentTurn({
      userId: user2.userId,
      profile: profile2,
      userMessage: "add D0002",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.11",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        pStep1 += 1;
        if (pStep1 === 1) {
          return toolCallResult("dp1", "add_to_cart", { dish_id: "D0002" });
        }
        return textResult("Added D0002.");
      }),
    });

    let pStep2 = 0;
    const blockedPreview = await runAgentTurn({
      userId: user2.userId,
      profile: profile2,
      conversationId: setupTurn.conversationId,
      userMessage: "actually I'm vegetarian today, preview my order",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.11",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        pStep2 += 1;
        if (pStep2 === 1) {
          return toolCallResult("dp2", "preview_order", {});
        }
        return textResult("Preview blocked due to vegetarian preference.");
      }),
    });
    expect(blockedPreview.pendingConfirmation).toBeNull();
    expect(
      blockedPreview.toolCalls.some(
        (t) =>
          t.toolName === "preview_order" &&
          t.isError &&
          t.summary.includes("DIET_BLOCKED"),
      ),
    ).toBe(true);
  });

  it("supports read-only 'your usual' lookup isolated per user with safety rules still enforced", async () => {
    const userA = await signup({
      email: "usual-a@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
    });
    const userB = await signup({
      email: "usual-b@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
    });
    const profileA = await getProfile(userA.userId);
    const profileB = await getProfile(userB.userId);

    // User A places an order for D0001.
    let step1 = 0;
    const preview = await runAgentTurn({
      userId: userA.userId,
      profile: profileA,
      userMessage: "order D0001 and preview",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.12",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        step1 += 1;
        if (step1 === 1) return toolCallResult("u1", "add_to_cart", { dish_id: "D0001" });
        if (step1 === 2) return toolCallResult("u2", "preview_order", {});
        return textResult("Preview ready.");
      }),
    });
    await runAgentTurn({
      userId: userA.userId,
      profile: profileA,
      conversationId: preview.conversationId,
      userMessage: "yes",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.12",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => textResult("unused")),
    });

    // User B sees zero past orders (strict user isolation).
    const usualB = await getUserUsualOrders(userB.userId, OPEN_DAY_IST);
    expect(usualB.recent_orders).toEqual([]);
    expect(usualB.top_dishes).toEqual([]);

    // User A asks for "my usual" with a stricter Jain diet today -> get_usual_orders
    // returns D0001, then add_to_cart is STILL blocked (D0001 is not Jain-friendly)!
    let step2 = 0;
    const reorderTurn = await runAgentTurn({
      userId: userA.userId,
      profile: profileA,
      userMessage: "get my usual, I'm eating jain today",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.12",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        step2 += 1;
        if (step2 === 1) return toolCallResult("u3", "get_usual_orders", {});
        if (step2 === 2) return toolCallResult("u4", "add_to_cart", { dish_id: "D0001" });
        return textResult("Your usual D0001 is not Jain-friendly.");
      }),
    });
    expect(
      reorderTurn.toolCalls.some(
        (t) => t.toolName === "get_usual_orders" && !t.isError,
      ),
    ).toBe(true);
    expect(
      reorderTurn.toolCalls.some(
        (t) =>
          t.toolName === "add_to_cart" &&
          t.isError &&
          t.summary.includes("DIET_BLOCKED"),
      ),
    ).toBe(true);
    expect(profileB.userId).not.toBe(profileA.userId);
  });

  it("blocks 'peanuts make me very sick' even if model omits exclude_allergens", async () => {
    const user = await signup({
      email: "agent-sick-phrase@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
    });
    const profile = await getProfile(user.userId);

    let step = 0;
    const turn = await runAgentTurn({
      userId: user.userId,
      profile,
      userMessage: "peanuts make me very sick, add D0010",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.13",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      modelCandidates: fakeCandidate(async () => {
        step += 1;
        if (step === 1) {
          return toolCallResult("s1", "add_to_cart", { dish_id: "D0010" });
        }
        return textResult("Blocked due to peanut reaction.");
      }),
    });

    expect(turn.excludeAllergens).toEqual(["peanut"]);
    expect(
      turn.toolCalls.some((t) => t.toolName === "add_to_cart" && t.isError),
    ).toBe(true);
    const cart = await CartModel.findOne({ userId: user.userId }).lean();
    expect(cart?.items ?? []).toEqual([]);
  });

  it("always appends deterministic cart preview text when model omits total or address", async () => {
    const user = await signup({
      email: "agent-preview-fallback@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
      address: "100 Indiranagar Main Rd",
    });
    const profile = await getProfile(user.userId);

    const emittedDeltas: string[] = [];
    let step = 0;
    const turn = await runAgentTurn({
      userId: user.userId,
      profile,
      userMessage: "order D0001 and show preview",
      mcpUrl: "http://localhost:3000/mcp",
      ip: "1.1.1.14",
      now: OPEN_DAY_IST,
      fetchFn: routeMcpFetch,
      onEvent: (event) => {
        if (event.type === "text_delta") emittedDeltas.push(event.text);
      },
      modelCandidates: fakeCandidate(async () => {
        step += 1;
        if (step === 1) return toolCallResult("pf1", "add_to_cart", { dish_id: "D0001" });
        if (step === 2) return toolCallResult("pf2", "preview_order", {});
        // Model lazily forgets to include items, total, address, and ETA.
        return textResult("Ready to order!");
      }),
    });

    expect(turn.pendingConfirmation?.total).toBe(343);
    expect(turn.reply).toContain("₹343");
    expect(turn.reply).toContain("100 Indiranagar Main Rd");
    expect(turn.reply).toContain("Reply **yes**");
    expect(emittedDeltas.join("")).toContain("₹343");
  });
});
