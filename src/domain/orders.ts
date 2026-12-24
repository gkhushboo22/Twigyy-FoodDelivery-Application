import mongoose from "mongoose";
import { clearCart, findCartByUserId } from "@/db/queries/carts";
import {
  claimConfirmationAtomic,
  findConfirmationByIdAndUserId,
  markLargeOrderPrompted,
} from "@/db/queries/confirmations";
import { findDishesByIds } from "@/db/queries/dishes";
import {
  cancelOrderAtomic,
  createOrder,
  findLatestOrderByUserId,
  findOrderByIdAndUserId,
  listOrdersByUserId,
} from "@/db/queries/orders";
import { findProfileByUserId } from "@/db/queries/profiles";
import { findRestaurantById } from "@/db/queries/restaurants";
import { computeCartHash, LARGE_ORDER_THRESHOLD } from "@/domain/confirm";
import { AppError, isAppError } from "@/domain/errors";
import { calculateCartEtaMinutes } from "@/domain/geo";
import { assertRestaurantOpen } from "@/domain/hours";
import { toDishRecord, toOrderView } from "@/domain/mappers";
import {
  assertDishAllowed,
  computeCartTotal,
  mergeAllergens,
} from "@/domain/rules";
import type { OrderItemSnapshot, OrderView } from "@/domain/types";
import {
  parseOrThrow,
  placeOrderSchema,
  type PlaceOrderInput,
} from "@/domain/validation";

const CANCELLABLE_WINDOW_MS = 2 * 60_000;
const MAX_TRANSACTION_RETRIES = 3;

function isTransientWriteConflict(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const maybeErr = error as {
    code?: number;
    hasErrorLabel?: (label: string) => boolean;
    errorLabels?: string[];
  };
  if (maybeErr.code === 112) {
    return true;
  }
  if (typeof maybeErr.hasErrorLabel === "function") {
    if (maybeErr.hasErrorLabel("TransientTransactionError")) {
      return true;
    }
  }
  if (Array.isArray(maybeErr.errorLabels)) {
    return maybeErr.errorLabels.includes("TransientTransactionError");
  }
  return false;
}

function isDuplicateKeyError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  return (error as { code?: number }).code === 11000;
}

export async function placeOrder(
  userId: string,
  rawInput: PlaceOrderInput,
  now: Date,
): Promise<OrderView> {
  const input = parseOrThrow(placeOrderSchema, rawInput);

  for (let attempt = 1; attempt <= MAX_TRANSACTION_RETRIES; attempt += 1) {
    const session = await mongoose.startSession();
    let shouldMarkLargeOrderPrompted = false;
    try {
      let createdOrder: OrderView | null = null;

      await session.withTransaction(async () => {
        // 1. Load confirmation scoped to BOTH confirmationId and userId.
        const confirmation = await findConfirmationByIdAndUserId(
          input.confirmationId,
          userId,
          session,
        );
        if (!confirmation) {
          throw new AppError(
            "CONFIRMATION_INVALID",
            "Confirmation is invalid or not found. Call preview_order again.",
          );
        }
        if (confirmation.usedAt !== null) {
          throw new AppError(
            "CONFIRMATION_INVALID",
            "Confirmation has already been used.",
          );
        }
        if (confirmation.expiresAt.getTime() <= now.getTime()) {
          throw new AppError(
            "CONFIRMATION_EXPIRED",
            "Confirmation has expired. Please preview your order again.",
          );
        }

        // 2. Load profile and cart sequentially inside the same transaction.
        const profile = await findProfileByUserId(userId, session);
        const cart = await findCartByUserId(userId, session);
        if (!profile) {
          throw new AppError("NOT_FOUND", "User profile not found.");
        }
        if (!cart || cart.items.length === 0 || !cart.restaurantId) {
          throw new AppError(
            "CART_CHANGED",
            "Your cart has changed since the preview.",
          );
        }

        const restaurantDoc = await findRestaurantById(
          cart.restaurantId,
          session,
        );
        const dishDocs = await findDishesByIds(
          cart.items.map((item) => item.dishId),
          session,
        );
        if (!restaurantDoc) {
          throw new AppError(
            "NOT_FOUND",
            `Restaurant "${cart.restaurantId}" not found.`,
          );
        }

        const dishMap = new Map(
          dishDocs.map((doc) => [doc._id, toDishRecord(doc)]),
        );

        const hashItems: Array<{
          dishId: string;
          unitPrice: number;
          quantity: number;
        }> = [];
        const orderItems: OrderItemSnapshot[] = [];
        const prepMinutesList: number[] = [];

        for (const cartItem of cart.items) {
          const dish = dishMap.get(cartItem.dishId);
          if (!dish) {
            throw new AppError(
              "CART_CHANGED",
              "A dish in your cart is no longer available. Please preview again.",
            );
          }
          hashItems.push({
            dishId: dish.id,
            unitPrice: dish.price,
            quantity: cartItem.quantity,
          });
          orderItems.push({
            dishId: dish.id,
            name: dish.name,
            price: dish.price,
            quantity: cartItem.quantity,
          });
          prepMinutesList.push(dish.prepMinutes);
        }

        const total = computeCartTotal(hashItems);
        const currentHash = computeCartHash({
          restaurantId: restaurantDoc._id,
          items: hashItems,
          total,
          address: profile.address,
        });

        if (
          currentHash !== confirmation.cartHash ||
          total !== confirmation.total
        ) {
          throw new AppError(
            "CART_CHANGED",
            "Your cart, prices, or address changed since preview. Please preview again.",
          );
        }

        // 3. Re-run hours, diet, and allergen checks.
        assertRestaurantOpen(
          {
            id: restaurantDoc._id,
            name: restaurantDoc.name,
            isOpen: restaurantDoc.isOpen,
            openHours: restaurantDoc.openHours,
          },
          now,
        );

        const blockedAllergens = mergeAllergens(
          profile.allergens,
          cart.excludeAllergens,
        );
        for (const cartItem of cart.items) {
          const dish = dishMap.get(cartItem.dishId)!;
          assertDishAllowed(dish, profile.diet, blockedAllergens);
        }

        // 4. Two-step large-order acknowledgement gate (do NOT consume confirmationId).
        // The first place_order call for a >2000 order must ALWAYS fail and prompt again,
        // even if acknowledgeLargeOrder is true. Persist prompted state outside the rolled-back tx.
        if (total > LARGE_ORDER_THRESHOLD) {
          if (!confirmation.largeOrderPromptedAt) {
            shouldMarkLargeOrderPrompted = true;
            throw new AppError(
              "LARGE_ORDER_NOT_ACKNOWLEDGED",
              `Orders over ₹${LARGE_ORDER_THRESHOLD} require explicit second confirmation. Ask the user again, then retry with acknowledge_large_order: true.`,
              { total, threshold: LARGE_ORDER_THRESHOLD },
            );
          }
          if (!input.acknowledgeLargeOrder) {
            throw new AppError(
              "LARGE_ORDER_NOT_ACKNOWLEDGED",
              `Orders over ₹${LARGE_ORDER_THRESHOLD} require explicit acknowledgement (acknowledge_large_order: true).`,
              { total, threshold: LARGE_ORDER_THRESHOLD },
            );
          }
        }

        // 5. Claim confirmation atomically, create order, empty cart.
        const claimed = await claimConfirmationAtomic(
          input.confirmationId,
          userId,
          now,
          session,
        );
        if (!claimed) {
          throw new AppError(
            "CONFIRMATION_INVALID",
            "Confirmation is no longer valid.",
          );
        }

        const etaMinutes =
          calculateCartEtaMinutes(
            prepMinutesList,
            { lat: restaurantDoc.lat, lng: restaurantDoc.lng },
            { lat: profile.lat, lng: profile.lng },
          ) ?? 0;

        const orderDoc = await createOrder(
          {
            userId,
            confirmationId: input.confirmationId,
            restaurantId: restaurantDoc._id,
            items: orderItems,
            total,
            address: profile.address,
            etaMinutes,
            placedAt: now,
          },
          session,
        );

        await clearCart(userId, session);
        createdOrder = toOrderView(orderDoc, now);
      });

      if (!createdOrder) {
        throw new AppError(
          "CONFIRMATION_INVALID",
          "Order could not be placed.",
        );
      }

      return createdOrder;
    } catch (error: unknown) {
      if (shouldMarkLargeOrderPrompted) {
        await markLargeOrderPrompted(input.confirmationId, userId, now);
      }
      if (isAppError(error)) {
        throw error;
      }
      if (isDuplicateKeyError(error)) {
        throw new AppError(
          "CONFIRMATION_INVALID",
          "Confirmation has already been used.",
        );
      }
      if (isTransientWriteConflict(error) && attempt < MAX_TRANSACTION_RETRIES) {
        continue;
      }
      if (isTransientWriteConflict(error)) {
        throw new AppError(
          "CONFIRMATION_INVALID",
          "Confirmation could not be claimed due to a concurrent request.",
        );
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  throw new AppError(
    "CONFIRMATION_INVALID",
    "Confirmation could not be claimed due to a concurrent request.",
  );
}

export async function trackOrder(
  userId: string,
  orderId: string | undefined,
  now: Date,
): Promise<OrderView> {
  const orderDoc = orderId
    ? await findOrderByIdAndUserId(orderId, userId)
    : await findLatestOrderByUserId(userId);

  if (!orderDoc) {
    throw new AppError("NOT_FOUND", "Order not found.");
  }

  return toOrderView(orderDoc, now);
}

export async function listOrders(
  userId: string,
  now: Date,
): Promise<OrderView[]> {
  const orders = await listOrdersByUserId(userId);
  return orders.map((order) => toOrderView(order, now));
}

export async function cancelOrder(
  userId: string,
  orderId: string,
  now: Date,
): Promise<OrderView> {
  const earliestCancellablePlacedAt = new Date(
    now.getTime() - CANCELLABLE_WINDOW_MS,
  );

  const cancelled = await cancelOrderAtomic(
    orderId,
    userId,
    now,
    earliestCancellablePlacedAt,
  );
  if (cancelled) {
    return toOrderView(cancelled, now);
  }

  const existing = await findOrderByIdAndUserId(orderId, userId);
  if (!existing) {
    throw new AppError("NOT_FOUND", "Order not found.");
  }

  if (existing.cancelledAt !== null) {
    throw new AppError("CANNOT_CANCEL", "Order is already cancelled.");
  }

  throw new AppError(
    "CANNOT_CANCEL",
    "Order can only be cancelled while PLACED or ACCEPTED.",
  );
}
