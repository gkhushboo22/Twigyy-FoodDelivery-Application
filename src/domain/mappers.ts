import type { DishDoc } from "@/db/models/dish";
import type { OrderDoc } from "@/db/models/order";
import type { ProfileDoc } from "@/db/models/profile";
import type { RestaurantDoc } from "@/db/models/restaurant";
import type {
  City,
  DishRecord,
  OrderStatus,
  OrderTimelineEntry,
  OrderView,
  ProfileData,
  PublicDish,
  PublicRestaurant,
} from "@/domain/types";

/**
 * Explicit mapper for restaurant documents.
 * Intentionally NEVER copies `description` (untrusted dataset field with prompt injections).
 */
export function toPublicRestaurant(doc: Omit<RestaurantDoc, "description">): PublicRestaurant {
  return {
    id: doc._id,
    name: doc.name,
    city: doc.city,
    cuisine: doc.cuisine,
    lat: doc.lat,
    lng: doc.lng,
    rating: doc.rating,
    openHours: doc.openHours,
    isOpen: doc.isOpen,
    priceBand: doc.priceBand,
  };
}

export function toDishRecord(doc: DishDoc): DishRecord {
  return {
    id: doc._id,
    restaurantId: doc.restaurantId,
    name: doc.name,
    vegType: doc.vegType,
    jainFriendly: doc.jainFriendly,
    spiceLevel: doc.spiceLevel,
    allergens: [...doc.allergens],
    price: doc.price,
    prepMinutes: doc.prepMinutes,
    rating: doc.rating,
  };
}

export function toPublicDish(dish: DishRecord): PublicDish {
  return {
    id: dish.id,
    restaurantId: dish.restaurantId,
    name: dish.name,
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    spiceLevel: dish.spiceLevel,
    allergens: [...dish.allergens],
    price: dish.price,
    prepMinutes: dish.prepMinutes,
    rating: dish.rating,
  };
}

export function toProfileData(doc: ProfileDoc): ProfileData {
  return {
    userId: doc.userId,
    diet: doc.diet,
    allergens: [...doc.allergens],
    budget: doc.budget,
    city: doc.city as City,
    address: doc.address,
    lat: doc.lat,
    lng: doc.lng,
    profileCompleted: doc.profileCompleted !== false,
  };
}

const TIMELINE_OFFSETS_MINUTES: ReadonlyArray<{
  status: Exclude<OrderStatus, "CANCELLED">;
  offsetMinutes: number;
}> = [
  { status: "PLACED", offsetMinutes: 0 },
  { status: "ACCEPTED", offsetMinutes: 1 },
  { status: "PREPARING", offsetMinutes: 2 },
  { status: "OUT_FOR_DELIVERY", offsetMinutes: 5 },
  { status: "DELIVERED", offsetMinutes: 8 },
];

export function computeOrderStatus(
  placedAt: Date,
  cancelledAt: Date | null,
  now: Date,
): OrderStatus {
  if (cancelledAt) {
    return "CANCELLED";
  }

  const elapsedMs = now.getTime() - placedAt.getTime();
  const elapsedMinutes = elapsedMs / 60_000;

  if (elapsedMinutes < 1) return "PLACED";
  if (elapsedMinutes < 2) return "ACCEPTED";
  if (elapsedMinutes < 5) return "PREPARING";
  if (elapsedMinutes < 8) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}

export function buildOrderTimeline(
  placedAt: Date,
  cancelledAt: Date | null,
  now: Date,
): OrderTimelineEntry[] {
  const cutoff = cancelledAt ? cancelledAt.getTime() : now.getTime();

  return TIMELINE_OFFSETS_MINUTES.map(({ status, offsetMinutes }) => {
    const atMs = placedAt.getTime() + offsetMinutes * 60_000;
    return {
      status,
      at: new Date(atMs).toISOString(),
      completed: cutoff >= atMs,
    };
  });
}

export function toOrderView(doc: OrderDoc, now: Date): OrderView {
  return {
    id: doc._id.toString(),
    confirmationId: doc.confirmationId,
    restaurantId: doc.restaurantId,
    items: doc.items.map((item) => ({
      dishId: item.dishId,
      name: item.name,
      price: item.price,
      quantity: item.quantity,
    })),
    total: doc.total,
    address: doc.address,
    etaMinutes: doc.etaMinutes,
    status: computeOrderStatus(doc.placedAt, doc.cancelledAt, now),
    placedAt: doc.placedAt.toISOString(),
    cancelledAt: doc.cancelledAt ? doc.cancelledAt.toISOString() : null,
    timeline: buildOrderTimeline(doc.placedAt, doc.cancelledAt, now),
  };
}
