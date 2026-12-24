import { describe, expect, it, vi } from "vitest";
import type { ClientSession } from "mongoose";

let activeInFlight = 0;
let maxInFlight = 0;
const callOrder: string[] = [];

async function trackSequential<T>(label: string, result: T): Promise<T> {
  activeInFlight += 1;
  if (activeInFlight > maxInFlight) {
    maxInFlight = activeInFlight;
  }
  callOrder.push(`start:${label}`);
  await new Promise((resolve) => setTimeout(resolve, 10));
  callOrder.push(`end:${label}`);
  activeInFlight -= 1;
  return result;
}

vi.mock("mongoose", () => ({
  default: {
    startSession: async () => {
      const fakeSession = {
        withTransaction: async (fn: () => Promise<void>) => {
          await fn();
        },
        endSession: async () => {},
      } as unknown as ClientSession;
      return fakeSession;
    },
  },
}));

vi.mock("@/db/queries/confirmations", () => ({
  findConfirmationByIdAndUserId: async () =>
    trackSequential("confirmation", {
      _id: "conf-1",
      userId: "user-1",
      cartHash:
        "35f7168be0de4d562d9f5d7904ff54a83cf68e139d0f0b4d11ab857be9c42e80",
      total: 343,
      expiresAt: new Date("2026-06-15T19:05:00+05:30"),
      usedAt: null,
      largeOrderPromptedAt: null,
    }),
  markLargeOrderPrompted: async () => null,
  claimConfirmationAtomic: async () =>
    trackSequential("claim", {
      _id: "conf-1",
      userId: "user-1",
      cartHash: "unused",
      total: 343,
      expiresAt: new Date("2026-06-15T19:05:00+05:30"),
      usedAt: new Date("2026-06-15T19:00:00+05:30"),
    }),
}));

vi.mock("@/db/queries/profiles", () => ({
  findProfileByUserId: async () =>
    trackSequential("profile", {
      userId: "user-1",
      diet: "veg",
      allergens: [],
      budget: 500,
      city: "Bengaluru",
      address: "MG Road",
      lat: 12.97,
      lng: 77.59,
    }),
}));

vi.mock("@/db/queries/carts", () => ({
  findCartByUserId: async () =>
    trackSequential("cart", {
      userId: "user-1",
      restaurantId: "R001",
      excludeAllergens: [],
      items: [{ dishId: "D0001", quantity: 1 }],
    }),
  clearCart: async () => trackSequential("clearCart", undefined),
}));

vi.mock("@/db/queries/restaurants", () => ({
  findRestaurantById: async () =>
    trackSequential("restaurant", {
      _id: "R001",
      name: "Chaat Hub 1",
      city: "Bengaluru",
      cuisine: "South Indian",
      lat: 12.97,
      lng: 77.59,
      rating: 4.7,
      openHours: "10:00-23:00",
      isOpen: true,
      priceBand: 2,
    }),
}));

vi.mock("@/db/queries/dishes", () => ({
  findDishesByIds: async () =>
    trackSequential("dishes", [
      {
        _id: "D0001",
        restaurantId: "R001",
        name: "Mysore Masala Dosa",
        vegType: "veg",
        jainFriendly: false,
        spiceLevel: 4,
        allergens: [],
        price: 343,
        prepMinutes: 10,
        rating: 4.1,
      },
    ]),
}));

vi.mock("@/db/queries/orders", () => ({
  createOrder: async (data: {
    userId: string;
    confirmationId: string;
    restaurantId: string;
    items: Array<{ dishId: string; name: string; price: number; quantity: number }>;
    total: number;
    address: string;
    etaMinutes: number;
    placedAt: Date;
  }) =>
    trackSequential("createOrder", {
      _id: { toString: () => "order-1" },
      ...data,
      cancelledAt: null,
    }),
  findOrderByIdAndUserId: async () => null,
  findLatestOrderByUserId: async () => null,
  listOrdersByUserId: async () => [],
  cancelOrderAtomic: async () => null,
}));

import { computeCartHash } from "@/domain/confirm";
import { placeOrder } from "@/domain/orders";
import { findConfirmationByIdAndUserId } from "@/db/queries/confirmations";

describe("placeOrder transaction sequencing", () => {
  it("runs all transaction operations sequentially without overlapping awaits", async () => {
    const expectedHash = computeCartHash({
      restaurantId: "R001",
      items: [{ dishId: "D0001", unitPrice: 343, quantity: 1 }],
      total: 343,
      address: "MG Road",
    });

    const confirmations = await import("@/db/queries/confirmations");
    vi.spyOn(confirmations, "findConfirmationByIdAndUserId").mockImplementationOnce(
      async () =>
        trackSequential("confirmation", {
          _id: "conf-1",
          userId: "user-1",
          cartHash: expectedHash,
          total: 343,
          expiresAt: new Date("2026-06-15T19:05:00+05:30"),
          usedAt: null,
          largeOrderPromptedAt: null,
        } as Awaited<ReturnType<typeof findConfirmationByIdAndUserId>>),
    );

    activeInFlight = 0;
    maxInFlight = 0;
    callOrder.length = 0;

    const order = await placeOrder(
      "user-1",
      { confirmationId: "conf-1" },
      new Date("2026-06-15T19:00:00+05:30"),
    );

    expect(order.id).toBe("order-1");
    expect(maxInFlight).toBe(1);
    expect(callOrder).toEqual([
      "start:confirmation",
      "end:confirmation",
      "start:profile",
      "end:profile",
      "start:cart",
      "end:cart",
      "start:restaurant",
      "end:restaurant",
      "start:dishes",
      "end:dishes",
      "start:claim",
      "end:claim",
      "start:createOrder",
      "end:createOrder",
      "start:clearCart",
      "end:clearCart",
    ]);
  });
});
