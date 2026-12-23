import crypto from "node:crypto";
import { findCartByUserId } from "@/db/queries/carts";
import { createConfirmation } from "@/db/queries/confirmations";
import { findDishesByIds } from "@/db/queries/dishes";
import { findProfileByUserId } from "@/db/queries/profiles";
import { findRestaurantById } from "@/db/queries/restaurants";
import { AppError } from "@/domain/errors";
import { calculateCartEtaMinutes } from "@/domain/geo";
import { assertRestaurantOpen } from "@/domain/hours";
import { toDishRecord } from "@/domain/mappers";
import {
  assertDishAllowed,
  computeCartTotal,
  computeLineTotal,
  mergeAllergens,
} from "@/domain/rules";
import type { OrderItemSnapshot, OrderPreviewResult } from "@/domain/types";

export const CONFIRMATION_TTL_MS = 5 * 60_000;
export const LARGE_ORDER_THRESHOLD = 2000;

export interface CartSnapshotForHash {
  restaurantId: string;
  items: ReadonlyArray<{
    dishId: string;
    unitPrice: number;
    quantity: number;
  }>;
  total: number;
  address: string;
}

export function computeCartHash(snapshot: CartSnapshotForHash): string {
  const sortedItems = [...snapshot.items]
    .map((item) => ({
      dishId: item.dishId,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
    }))
    .sort((a, b) => a.dishId.localeCompare(b.dishId));

  const payload = JSON.stringify({
    restaurantId: snapshot.restaurantId,
    items: sortedItems,
    total: snapshot.total,
    address: snapshot.address.trim(),
  });

  return crypto.createHash("sha256").update(payload).digest("hex");
}

export function generateConfirmationId(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export async function previewOrder(
  userId: string,
  now: Date,
): Promise<OrderPreviewResult> {
  const [profile, cart] = await Promise.all([
    findProfileByUserId(userId),
    findCartByUserId(userId),
  ]);

  if (!profile) {
    throw new AppError("NOT_FOUND", "User profile not found.");
  }

  if (!cart || cart.items.length === 0 || !cart.restaurantId) {
    throw new AppError("CART_EMPTY", "Your cart is empty.");
  }

  const [restaurantDoc, dishDocs] = await Promise.all([
    findRestaurantById(cart.restaurantId),
    findDishesByIds(cart.items.map((item) => item.dishId)),
  ]);

  if (!restaurantDoc) {
    throw new AppError(
      "NOT_FOUND",
      `Restaurant "${cart.restaurantId}" not found.`,
    );
  }

  assertRestaurantOpen(
    {
      id: restaurantDoc._id,
      name: restaurantDoc.name,
      isOpen: restaurantDoc.isOpen,
      openHours: restaurantDoc.openHours,
    },
    now,
  );

  const dishMap = new Map(
    dishDocs.map((doc) => [doc._id, toDishRecord(doc)]),
  );
  const blockedAllergens = mergeAllergens(
    profile.allergens,
    cart.excludeAllergens,
  );

  const previewItems: OrderPreviewResult["items"] = [];
  const snapshots: OrderItemSnapshot[] = [];
  const prepMinutesList: number[] = [];

  for (const cartItem of cart.items) {
    const dish = dishMap.get(cartItem.dishId);
    if (!dish) {
      throw new AppError(
        "NOT_FOUND",
        `Dish "${cartItem.dishId}" is no longer available.`,
      );
    }

    assertDishAllowed(dish, profile.diet, blockedAllergens);

    const lineTotal = computeLineTotal(dish.price, cartItem.quantity);
    previewItems.push({
      dishId: dish.id,
      name: dish.name,
      unitPrice: dish.price,
      quantity: cartItem.quantity,
      lineTotal,
    });
    snapshots.push({
      dishId: dish.id,
      name: dish.name,
      price: dish.price,
      quantity: cartItem.quantity,
    });
    prepMinutesList.push(dish.prepMinutes);
  }

  const total = computeCartTotal(previewItems);
  const etaMinutes =
    calculateCartEtaMinutes(
      prepMinutesList,
      { lat: restaurantDoc.lat, lng: restaurantDoc.lng },
      { lat: profile.lat, lng: profile.lng },
    ) ?? 0;

  const warnings: string[] = [];
  if (total > profile.budget) {
    warnings.push(
      `Order total (₹${total}) exceeds your budget of ₹${profile.budget}.`,
    );
  }
  const requiresLargeOrderConfirmation = total > LARGE_ORDER_THRESHOLD;
  if (requiresLargeOrderConfirmation) {
    warnings.push(
      `Order total exceeds ₹${LARGE_ORDER_THRESHOLD}. Explicit acknowledgement is required to place this order.`,
    );
  }

  const cartHash = computeCartHash({
    restaurantId: restaurantDoc._id,
    items: previewItems,
    total,
    address: profile.address,
  });

  const confirmationId = generateConfirmationId();
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);

  await createConfirmation({
    id: confirmationId,
    userId,
    cartHash,
    total,
    expiresAt,
  });

  return {
    confirmationId,
    expiresAt: expiresAt.toISOString(),
    restaurantId: restaurantDoc._id,
    restaurantName: restaurantDoc.name,
    items: previewItems,
    total,
    address: profile.address,
    etaMinutes,
    warnings,
    requiresLargeOrderConfirmation,
  };
}
