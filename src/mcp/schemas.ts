import { z } from "zod";
import type { MenuResult } from "@/domain/search";
import {
  CART_MODES,
  ORDER_STATUSES,
  VEG_TYPES,
  type CartView,
  type MenuDish,
  type OrderPreviewResult,
  type OrderView,
  type PublicDish,
  type PublicRestaurant,
  type RestaurantSearchResult,
} from "@/domain/types";

function nullToUndefined(value: unknown): unknown {
  return value === null ? undefined : value;
}

function parseNumericString(value: unknown): unknown {
  if (value === null) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed !== "" && /^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      return Number(trimmed);
    }
  }
  return value;
}

function parseBooleanString(value: unknown): unknown {
  if (value === null) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim().toLowerCase();
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
  }
  return value;
}

function normalizeExcludeAllergens(value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? undefined : [trimmed];
  }
  return value;
}

function normalizeId(value: unknown): unknown {
  if (typeof value === "string") {
    return value.trim().toUpperCase();
  }
  return value;
}

const restaurantIdSchema = z.preprocess(
  normalizeId,
  z
    .string()
    .min(1)
    .max(20)
    .describe('Restaurant ID (case-insensitive, trimmed). Example: "R001".'),
);

const dishIdSchema = z.preprocess(
  normalizeId,
  z
    .string()
    .min(1)
    .max(20)
    .describe('Dish ID (case-insensitive, trimmed). Example: "D0001".'),
);

const orderIdSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  z
    .string()
    .min(1)
    .max(64)
    .describe('Order ID returned by place_order. Example: "67a1b2c3d4e5f60718293a4b".'),
);

const confirmationIdSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  z
    .string()
    .min(1)
    .max(128)
    .describe(
      'Confirmation ID returned by preview_order (valid for 5 minutes). Example: "AbCdEf123456".',
    ),
);

const excludeAllergensInputSchema = z.preprocess(
  normalizeExcludeAllergens,
  z
    .array(z.string().trim().min(1).max(40))
    .max(30)
    .optional(),
).describe(
  'Extra allergens or ingredients to exclude in addition to the user profile (only adds restrictions; never removes profile restrictions). Accepts a single string (e.g. "peanut") or an array (e.g. ["peanut", "dairy"]). Accepts aliases like "peanuts", "groundnut", "nut-free", "dairy-free", "paneer", "cashew", "seafood", or unknown words like "mustard".',
);

function optionalString(max: number, description: string) {
  return z
    .preprocess(nullToUndefined, z.string().trim().max(max).optional())
    .describe(description);
}

function optionalInt(min: number, max: number, description: string) {
  return z
    .preprocess(parseNumericString, z.number().int().min(min).max(max).optional())
    .describe(description);
}

function optionalNumber(min: number, max: number, description: string) {
  return z
    .preprocess(
      parseNumericString,
      z.number().finite().min(min).max(max).optional(),
    )
    .describe(description);
}

function optionalBool(description: string) {
  return z
    .preprocess(parseBooleanString, z.boolean().optional())
    .describe(description);
}

// ---------- Tool Input Schemas (z.object ignores harmless unknown extra fields) ----------

export const searchRestaurantsInputSchema = z.object({
  query: optionalString(
    100,
    'Dish or restaurant name search text. Example: "spicy dosa" or "Chaat Hub 1".',
  ),
  cuisine: optionalString(
    60,
    'Cuisine filter (case-insensitive substring). Example: "South Indian".',
  ),
  veg_only: optionalBool('If true, return only vegetarian dishes. Example: true.'),
  max_price: optionalInt(
    1,
    100_000,
    'Maximum price per dish in integer rupees. Example: 300.',
  ),
  min_rating: optionalNumber(
    0,
    5,
    'Minimum restaurant rating from 0 to 5. Example: 4.0.',
  ),
  max_eta_minutes: optionalInt(
    1,
    300,
    'Maximum estimated delivery time in minutes (prep + travel at 20 km/h). Example: 30.',
  ),
  min_spice: optionalInt(
    0,
    5,
    'Minimum spice level from 0 (none) to 5 (very spicy). Example: 3.',
  ),
  max_spice: optionalInt(
    0,
    5,
    'Maximum spice level from 0 (none) to 5 (very spicy). Example: 2.',
  ),
  exclude_allergens: excludeAllergensInputSchema,
});

export const getMenuInputSchema = z.object({
  restaurant_id: restaurantIdSchema,
});

export const addToCartInputSchema = z.object({
  dish_id: dishIdSchema,
  quantity: z
    .preprocess(
      (value) =>
        value === undefined || value === null ? 1 : parseNumericString(value),
      z.number().int().min(0).max(50),
    )
    .default(1)
    .describe(
      'Quantity of the dish (1-50 for add/set; 0 removes when mode is "set"). Defaults to 1. Example: 2.',
    ),
  mode: z
    .preprocess(
      (value) => {
        if (value === undefined || value === null) return "add";
        return typeof value === "string" ? value.trim().toLowerCase() : value;
      },
      z.enum(CART_MODES),
    )
    .default("add")
    .describe(
      'Cart update mode: "add" (default, adds to current quantity), "set" (sets exact quantity; 0 removes), or "remove". Example: "add".',
    ),
  replace_cart: optionalBool(
    'Set true ONLY after asking the user to replace items from a different restaurant. Example: false.',
  ),
  exclude_allergens: excludeAllergensInputSchema,
});

export const viewCartInputSchema = z.object({});

export const previewOrderInputSchema = z.object({});

export const placeOrderInputSchema = z.object({
  confirmation_id: confirmationIdSchema,
  acknowledge_large_order: optionalBool(
    'Set true ONLY after the user confirms a total above ₹2,000 a second time. Never set this on your own. Example: false.',
  ),
});

export const trackOrderInputSchema = z.object({
  order_id: z
    .preprocess(
      (value) => {
        if (value === null || value === undefined) return undefined;
        return typeof value === "string" ? value.trim() : value;
      },
      z.string().min(1).max(64).optional(),
    )
    .describe(
      'Optional order ID. If omitted, returns the user\'s most recent order. Example: "67a1b2c3d4e5f60718293a4b".',
    ),
});

export const cancelOrderInputSchema = z.object({
  order_id: orderIdSchema,
});

// ---------- Tool Output Schemas (snake_case, matching src/domain/types.ts) ----------

export const publicRestaurantOutputSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
});

export const publicDishOutputSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
});

export const menuDishOutputSchema = publicDishOutputSchema.extend({
  allowed: z.boolean(),
  reason: z.string().nullable(),
});

export const searchRestaurantsOutputSchema = z.object({
  restaurants: z.array(
    publicRestaurantOutputSchema.extend({
      eta_minutes: z.number(),
      dishes: z.array(publicDishOutputSchema),
    }),
  ),
  message: z.string().optional(),
});

export const getMenuOutputSchema = z.object({
  restaurant: publicRestaurantOutputSchema,
  open: z.boolean(),
  opens_at: z.string(),
  open_reason: z.string().nullable(),
  dishes: z.array(menuDishOutputSchema),
});

export const cartOutputSchema = z.object({
  restaurant_id: z.string().nullable(),
  restaurant_name: z.string().nullable(),
  exclude_allergens: z.array(z.string()),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      unit_price: z.number(),
      quantity: z.number(),
      line_total: z.number(),
      prep_minutes: z.number(),
      veg_type: z.enum(VEG_TYPES),
      jain_friendly: z.boolean(),
      allergens: z.array(z.string()),
    }),
  ),
  total: z.number(),
  eta_minutes: z.number().nullable(),
  warnings: z.array(z.string()),
  removed_items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      reason: z.string(),
    }),
  ),
});

export const previewOrderOutputSchema = z.object({
  confirmation_id: z.string(),
  expires_at: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      unit_price: z.number(),
      quantity: z.number(),
      line_total: z.number(),
    }),
  ),
  total: z.number(),
  address: z.string(),
  eta_minutes: z.number(),
  warnings: z.array(z.string()),
  requires_large_order_confirmation: z.boolean(),
});

export const orderOutputSchema = z.object({
  id: z.string(),
  confirmation_id: z.string(),
  restaurant_id: z.string(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      price: z.number(),
      quantity: z.number(),
    }),
  ),
  total: z.number(),
  address: z.string(),
  eta_minutes: z.number(),
  status: z.enum(ORDER_STATUSES),
  placed_at: z.string(),
  cancelled_at: z.string().nullable(),
  timeline: z.array(
    z.object({
      status: z.enum([
        "PLACED",
        "ACCEPTED",
        "PREPARING",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
      ]),
      at: z.string(),
      completed: z.boolean(),
    }),
  ),
});

// ---------- Single-place camelCase -> snake_case mappers ----------

export function toSnakeRestaurant(restaurant: PublicRestaurant) {
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    lat: restaurant.lat,
    lng: restaurant.lng,
    rating: restaurant.rating,
    open_hours: restaurant.openHours,
    is_open: restaurant.isOpen,
    price_band: restaurant.priceBand,
  };
}

export function toSnakeDish(dish: PublicDish) {
  return {
    id: dish.id,
    restaurant_id: dish.restaurantId,
    name: dish.name,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: [...dish.allergens],
    price: dish.price,
    prep_minutes: dish.prepMinutes,
    rating: dish.rating,
  };
}

export function toSnakeMenuDish(dish: MenuDish) {
  return {
    ...toSnakeDish(dish),
    allowed: dish.allowed,
    reason: dish.reason,
  };
}

export function toSnakeSearchResult(result: RestaurantSearchResult) {
  return {
    ...toSnakeRestaurant(result),
    eta_minutes: result.etaMinutes,
    dishes: result.dishes.map(toSnakeDish),
  };
}

export function toSnakeMenuResult(menu: MenuResult) {
  return {
    restaurant: toSnakeRestaurant(menu.restaurant),
    open: menu.open,
    opens_at: menu.opensAt,
    open_reason: menu.openReason,
    dishes: menu.dishes.map(toSnakeMenuDish),
  };
}

export function toSnakeCartView(cart: CartView) {
  return {
    restaurant_id: cart.restaurantId,
    restaurant_name: cart.restaurantName,
    exclude_allergens: [...cart.excludeAllergens],
    items: cart.items.map((item) => ({
      dish_id: item.dishId,
      name: item.name,
      unit_price: item.unitPrice,
      quantity: item.quantity,
      line_total: item.lineTotal,
      prep_minutes: item.prepMinutes,
      veg_type: item.vegType,
      jain_friendly: item.jainFriendly,
      allergens: [...item.allergens],
    })),
    total: cart.total,
    eta_minutes: cart.etaMinutes,
    warnings: [...cart.warnings],
    removed_items: cart.removedItems.map((removed) => ({
      dish_id: removed.dishId,
      name: removed.name,
      reason: removed.reason,
    })),
  };
}

export function toSnakeOrderPreview(preview: OrderPreviewResult) {
  return {
    confirmation_id: preview.confirmationId,
    expires_at: preview.expiresAt,
    restaurant_id: preview.restaurantId,
    restaurant_name: preview.restaurantName,
    items: preview.items.map((item) => ({
      dish_id: item.dishId,
      name: item.name,
      unit_price: item.unitPrice,
      quantity: item.quantity,
      line_total: item.lineTotal,
    })),
    total: preview.total,
    address: preview.address,
    eta_minutes: preview.etaMinutes,
    warnings: [...preview.warnings],
    requires_large_order_confirmation: preview.requiresLargeOrderConfirmation,
  };
}

export function toSnakeOrderView(order: OrderView) {
  return {
    id: order.id,
    confirmation_id: order.confirmationId,
    restaurant_id: order.restaurantId,
    items: order.items.map((item) => ({
      dish_id: item.dishId,
      name: item.name,
      price: item.price,
      quantity: item.quantity,
    })),
    total: order.total,
    address: order.address,
    eta_minutes: order.etaMinutes,
    status: order.status,
    placed_at: order.placedAt,
    cancelled_at: order.cancelledAt,
    timeline: order.timeline.map((entry) => ({
      status: entry.status,
      at: entry.at,
      completed: entry.completed,
    })),
  };
}
