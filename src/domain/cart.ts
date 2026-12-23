import { findCartByUserId, saveCart } from "@/db/queries/carts";
import { findDishById, findDishesByIds } from "@/db/queries/dishes";
import { findProfileByUserId } from "@/db/queries/profiles";
import { findRestaurantById } from "@/db/queries/restaurants";
import { AppError } from "@/domain/errors";
import { calculateCartEtaMinutes } from "@/domain/geo";
import { assertRestaurantOpen, getRestaurantOpenState } from "@/domain/hours";
import { toDishRecord } from "@/domain/mappers";
import {
  assertDishAllowed,
  computeCartTotal,
  computeLineTotal,
  evaluateDishSafety,
  mergeAllergens,
} from "@/domain/rules";
import type { CartItemView, CartView, DishRecord } from "@/domain/types";
import {
  addToCartSchema,
  parseOrThrow,
  type AddToCartInput,
} from "@/domain/validation";

const MAX_ITEM_QUANTITY = 50;

export async function addToCart(
  userId: string,
  rawInput: AddToCartInput,
  now: Date,
): Promise<CartView> {
  const input = parseOrThrow(addToCartSchema, rawInput);

  const [profile, existingCart] = await Promise.all([
    findProfileByUserId(userId),
    findCartByUserId(userId),
  ]);

  if (!profile) {
    throw new AppError("NOT_FOUND", "User profile not found.");
  }

  const currentRestaurantId = existingCart?.restaurantId ?? null;
  const currentItems = existingCart ? [...existingCart.items] : [];
  const existingExclusions = existingCart?.excludeAllergens ?? [];
  const nextExclusions = mergeAllergens(
    existingExclusions,
    input.excludeAllergens ?? [],
  );
  const blockedAllergens = mergeAllergens(profile.allergens, nextExclusions);

  // Persist newly added exclusions immediately so even a rejected dish add never drops them.
  const hasNewExclusions =
    nextExclusions.length !== existingExclusions.length ||
    nextExclusions.some((term) => !existingExclusions.includes(term));
  if (hasNewExclusions) {
    await saveCart({
      userId,
      restaurantId: currentRestaurantId,
      excludeAllergens: nextExclusions,
      items: currentItems,
    });
  }

  let nextRestaurantId = currentRestaurantId;
  let nextItems = currentItems.map((item) => ({
    dishId: item.dishId,
    quantity: item.quantity,
  }));

  if (input.mode === "remove" || (input.mode === "set" && input.quantity === 0)) {
    nextItems = nextItems.filter((item) => item.dishId !== input.dishId);
  } else {
    const qty = input.quantity;
    if (qty === undefined || qty < 1 || qty > MAX_ITEM_QUANTITY) {
      throw new AppError(
        "VALIDATION_ERROR",
        `Quantity must be an integer between 1 and ${MAX_ITEM_QUANTITY}.`,
      );
    }

    const dishDoc = await findDishById(input.dishId);
    if (!dishDoc) {
      throw new AppError("NOT_FOUND", `Dish "${input.dishId}" not found.`);
    }

    const restaurantDoc = await findRestaurantById(dishDoc.restaurantId);
    if (!restaurantDoc) {
      throw new AppError(
        "NOT_FOUND",
        `Restaurant "${dishDoc.restaurantId}" not found.`,
      );
    }

    if (restaurantDoc.city !== profile.city) {
      throw new AppError(
        "VALIDATION_ERROR",
        `Cannot add dish from ${restaurantDoc.city} to a cart for ${profile.city}.`,
        {
          dishId: dishDoc._id,
          restaurantCity: restaurantDoc.city,
          userCity: profile.city,
        },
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

    const dish = toDishRecord(dishDoc);
    assertDishAllowed(dish, profile.diet, blockedAllergens);

    const hasExistingItems = nextItems.length > 0;
    if (
      hasExistingItems &&
      nextRestaurantId !== null &&
      nextRestaurantId !== dish.restaurantId
    ) {
      if (!input.replaceCart) {
        throw new AppError(
          "DIFFERENT_RESTAURANT",
          "Your cart has items from another restaurant. Pass replaceCart: true to replace it.",
          {
            currentRestaurantId: nextRestaurantId,
            requestedRestaurantId: dish.restaurantId,
          },
        );
      }
      nextItems = [];
      nextRestaurantId = dish.restaurantId;
    } else if (!hasExistingItems || nextRestaurantId === null) {
      nextRestaurantId = dish.restaurantId;
    }

    const existingIndex = nextItems.findIndex(
      (item) => item.dishId === dish.id,
    );
    if (existingIndex >= 0) {
      const currentItem = nextItems[existingIndex]!;
      const updatedQty =
        input.mode === "add" ? currentItem.quantity + qty : qty;
      if (updatedQty > MAX_ITEM_QUANTITY) {
        throw new AppError(
          "VALIDATION_ERROR",
          `Quantity must be an integer between 1 and ${MAX_ITEM_QUANTITY}.`,
        );
      }
      nextItems[existingIndex] = { dishId: dish.id, quantity: updatedQty };
    } else {
      nextItems.push({ dishId: dish.id, quantity: qty });
    }
  }

  // Re-validate all remaining items against the updated exclusion set; remove unsafe ones.
  const removedItems: Array<{ dishId: string; name: string; reason: string }> = [];
  if (nextItems.length > 0) {
    const remainingDocs = await findDishesByIds(
      nextItems.map((item) => item.dishId),
    );
    const dishMap = new Map<string, DishRecord>(
      remainingDocs.map((doc) => [doc._id, toDishRecord(doc)]),
    );

    const safeItems: Array<{ dishId: string; quantity: number }> = [];
    for (const item of nextItems) {
      const dish = dishMap.get(item.dishId);
      if (!dish) {
        removedItems.push({
          dishId: item.dishId,
          name: item.dishId,
          reason: "Dish is no longer available.",
        });
        continue;
      }
      const safety = evaluateDishSafety(dish, profile.diet, blockedAllergens);
      if (!safety.allowed) {
        removedItems.push({
          dishId: dish.id,
          name: dish.name,
          reason: safety.reason ?? "Blocked by updated dietary/allergen rules.",
        });
        continue;
      }
      safeItems.push(item);
    }
    nextItems = safeItems;
  }

  if (nextItems.length === 0) {
    nextRestaurantId = null;
  }

  await saveCart({
    userId,
    restaurantId: nextRestaurantId,
    excludeAllergens: nextExclusions,
    items: nextItems,
  });

  const view = await viewCart(userId, now);
  return {
    ...view,
    removedItems,
  };
}

export async function viewCart(userId: string, now: Date): Promise<CartView> {
  const [profile, cart] = await Promise.all([
    findProfileByUserId(userId),
    findCartByUserId(userId),
  ]);

  if (!profile) {
    throw new AppError("NOT_FOUND", "User profile not found.");
  }

  if (!cart || cart.items.length === 0 || !cart.restaurantId) {
    return {
      restaurantId: null,
      restaurantName: null,
      excludeAllergens: cart?.excludeAllergens ?? [],
      items: [],
      total: 0,
      etaMinutes: null,
      warnings: [],
      removedItems: [],
    };
  }

  const [restaurantDoc, dishDocs] = await Promise.all([
    findRestaurantById(cart.restaurantId),
    findDishesByIds(cart.items.map((item) => item.dishId)),
  ]);

  const dishMap = new Map<string, DishRecord>(
    dishDocs.map((doc) => [doc._id, toDishRecord(doc)]),
  );

  const blockedAllergens = mergeAllergens(
    profile.allergens,
    cart.excludeAllergens,
  );
  const warnings: string[] = [];
  const items: CartItemView[] = [];
  const prepMinutesList: number[] = [];

  for (const cartItem of cart.items) {
    const dish = dishMap.get(cartItem.dishId);
    if (!dish) {
      warnings.push(`Dish ${cartItem.dishId} is no longer available.`);
      continue;
    }

    const safety = evaluateDishSafety(dish, profile.diet, blockedAllergens);
    if (!safety.allowed && safety.reason) {
      warnings.push(`${dish.name} (${dish.id}): ${safety.reason}`);
    }

    items.push({
      dishId: dish.id,
      name: dish.name,
      unitPrice: dish.price,
      quantity: cartItem.quantity,
      lineTotal: computeLineTotal(dish.price, cartItem.quantity),
      prepMinutes: dish.prepMinutes,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      allergens: [...dish.allergens],
    });
    prepMinutesList.push(dish.prepMinutes);
  }

  const total = computeCartTotal(items);

  if (total > profile.budget) {
    warnings.push(
      `Cart total (₹${total}) exceeds your budget of ₹${profile.budget}.`,
    );
  }

  let etaMinutes: number | null = null;
  if (!restaurantDoc) {
    warnings.push("Restaurant is no longer available.");
  } else {
    const openState = getRestaurantOpenState(restaurantDoc, now);
    if (!openState.open && openState.reason) {
      warnings.push(openState.reason);
    }
    etaMinutes = calculateCartEtaMinutes(
      prepMinutesList,
      { lat: restaurantDoc.lat, lng: restaurantDoc.lng },
      { lat: profile.lat, lng: profile.lng },
    );
  }

  return {
    restaurantId: cart.restaurantId,
    restaurantName: restaurantDoc?.name ?? null,
    excludeAllergens: [...cart.excludeAllergens],
    items,
    total,
    etaMinutes,
    warnings,
    removedItems: [],
  };
}
