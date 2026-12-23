import type { ClientSession } from "mongoose";
import { RestaurantModel, type RestaurantDoc } from "@/db/models/restaurant";

export type SafeRestaurantDoc = Omit<RestaurantDoc, "description">;

const SAFE_PROJECTION = {
  _id: 1,
  name: 1,
  city: 1,
  cuisine: 1,
  lat: 1,
  lng: 1,
  rating: 1,
  openHours: 1,
  isOpen: 1,
  priceBand: 1,
} as const;

export async function findRestaurantById(
  restaurantId: string,
  session?: ClientSession,
): Promise<SafeRestaurantDoc | null> {
  const query = RestaurantModel.findById(restaurantId, SAFE_PROJECTION);
  if (session) {
    query.session(session);
  }
  return query.lean<SafeRestaurantDoc | null>();
}

export async function findRestaurantsByCity(
  city: string,
  options?: {
    onlyOpenFlag?: boolean;
    cuisineRegex?: RegExp;
    minRating?: number;
  },
): Promise<SafeRestaurantDoc[]> {
  const filter: Record<string, unknown> = { city };
  if (options?.onlyOpenFlag) {
    filter.isOpen = true;
  }
  if (options?.cuisineRegex) {
    filter.cuisine = options.cuisineRegex;
  }
  if (options?.minRating !== undefined) {
    filter.rating = { $gte: options.minRating };
  }
  return RestaurantModel.find(filter, SAFE_PROJECTION).lean<SafeRestaurantDoc[]>();
}

export async function findRestaurantCoordsByCity(
  city: string,
): Promise<Array<{ lat: number; lng: number }>> {
  return RestaurantModel.find({ city }, { _id: 0, lat: 1, lng: 1 }).lean<
    Array<{ lat: number; lng: number }>
  >();
}

export async function upsertRestaurant(doc: RestaurantDoc): Promise<void> {
  await RestaurantModel.updateOne(
    { _id: doc._id },
    { $set: doc },
    { upsert: true },
  );
}
