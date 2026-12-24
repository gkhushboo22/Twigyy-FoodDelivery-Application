import { describe, expect, it } from "vitest";
import {
  classifyCancelConfirmationMessage,
  classifyConfirmationMessage,
  decideConfirmationAction,
  shouldClearPendingOnTool,
  type PendingConfirmation,
} from "@/agent/gate";

const NOW = new Date("2026-12-24T13:00:00+05:30");

function makePending(overrides?: Partial<PendingConfirmation>): PendingConfirmation {
  return {
    confirmationId: "conf-123",
    total: 343,
    restaurantId: "R001",
    restaurantName: "Chaat Hub 1",
    address: "Bengaluru city centre",
    etaMinutes: 25,
    items: [
      {
        dishId: "D0001",
        name: "Mysore Masala Dosa",
        unitPrice: 343,
        quantity: 1,
        lineTotal: 343,
      },
    ],
    warnings: [],
    requiresLargeOrderConfirmation: false,
    largeOrderSecondPromptShown: false,
    createdAt: NOW.toISOString(),
    expiresAt: new Date(NOW.getTime() + 5 * 60_000).toISOString(),
    ...overrides,
  };
}

describe("confirmation gate (pure)", () => {
  it("accepts clear yes phrases and rejects questions, conditions, and changes", () => {
    for (const phrase of [
      "yes",
      "YES!",
      "confirm",
      "haan",
      "haanji",
      "yes place it",
      "yes, confirm",
      "ok go ahead",
      "place the order",
      "yes please",
    ]) {
      expect(classifyConfirmationMessage(phrase), phrase).toBe("yes");
    }

    for (const phrase of [
      "yes?",
      "yes but make it two",
      "yes, wait change the address",
      "confirm if it arrives in 20 min",
      "no",
      "cancel",
      "haan but no peanuts",
      "swap the paneer",
      "add one more",
      "what is the total?",
      "",
    ]) {
      expect(classifyConfirmationMessage(phrase), phrase).toBe("not_yes");
    }
  });

  it("places normal orders on a single clear yes", () => {
    const decision = decideConfirmationAction({
      pending: makePending({ total: 500 }),
      userMessage: "yes place it",
      now: NOW,
    });
    expect(decision).toEqual({
      action: "place_order",
      confirmationId: "conf-123",
      acknowledgeLargeOrder: false,
    });
  });

  it("requires two clear yeses for orders above ₹2,000", () => {
    const big = makePending({
      total: 2401,
      requiresLargeOrderConfirmation: true,
      largeOrderSecondPromptShown: false,
    });

    const firstYes = decideConfirmationAction({
      pending: big,
      userMessage: "yes",
      now: NOW,
    });
    expect(firstYes).toEqual({
      action: "require_large_order_second_yes",
      confirmationId: "conf-123",
      total: 2401,
    });

    const secondYes = decideConfirmationAction({
      pending: { ...big, largeOrderSecondPromptShown: true },
      userMessage: "confirm",
      now: NOW,
    });
    expect(secondYes).toEqual({
      action: "place_order",
      confirmationId: "conf-123",
      acknowledgeLargeOrder: true,
    });
  });

  it("clears pending confirmation on non-yes or cart mutation and rejects expired previews", () => {
    expect(
      decideConfirmationAction({
        pending: makePending(),
        userMessage: "yes but make it two",
        now: NOW,
      }),
    ).toEqual({ action: "clear_pending" });

    expect(
      decideConfirmationAction({
        pending: makePending({
          expiresAt: new Date(NOW.getTime() - 1000).toISOString(),
        }),
        userMessage: "yes",
        now: NOW,
      }).action,
    ).toBe("expired");

    expect(shouldClearPendingOnTool("add_to_cart")).toBe(true);
    expect(shouldClearPendingOnTool("view_cart")).toBe(false);
  });

  it("requires explicit confirmation before cancelling an order", () => {
    for (const phrase of [
      "yes",
      "YES!",
      "yes, cancel it",
      "cancel order",
      "haan cancel kar do",
      "confirm",
    ]) {
      expect(classifyCancelConfirmationMessage(phrase), phrase).toBe("yes");
    }

    for (const phrase of [
      "no",
      "keep it",
      "wait, don't cancel",
      "yes?",
      "maybe later",
      "never mind",
      "",
    ]) {
      expect(classifyCancelConfirmationMessage(phrase), phrase).toBe("not_yes");
    }
  });
});
