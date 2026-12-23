import type { ClientSession } from "mongoose";
import { DishModel, type DishDoc } from "@/db/models/dish";

export async function findDishById(
  dishId: string,
  session?: ClientSession,
): Promise<DishDoc | null> {
  const query = DishModel.findById(dishId);
  if (session) {
    query.session(session);
  }
  return query.lean<DishDoc | null>();
}

export async function findDishesByIds(
  dishIds: readonly string[],
  session?: ClientSession,
): Promise<DishDoc[]> {
  if (dishIds.length === 0) {
    return [];
  }
  const query = DishModel.find({ _id: { $in: [...dishIds] } });
  if (session) {
    query.session(session);
  }
  return query.lean<DishDoc[]>();
}

export async function findDishesByRestaurantId(
  restaurantId: string,
): Promise<DishDoc[]> {
  return DishModel.find({ restaurantId }).sort({ _id: 1 }).lean<DishDoc[]>();
}

export async function findDishesByRestaurantIds(
  restaurantIds: readonly string[],
  options?: {
    maxPrice?: number;
    minSpice?: number;
    maxSpice?: number;
    vegOnly?: boolean;
    nameRegex?: RegExp;
    unfilteredRestaurantIds?: readonly string[];
  },
): Promise<DishDoc[]> {
  if (restaurantIds.length === 0) {
    return [];
  }

  const filter: Record<string, unknown> = {};
  if (options?.maxPrice !== undefined) {
    filter.price = { $lte: options.maxPrice };
  }
  if (options?.minSpice !== undefined || options?.maxSpice !== undefined) {
    const spiceFilter: Record<string, number> = {};
    if (options.minSpice !== undefined) {
      spiceFilter.$gte = options.minSpice;
    }
    if (options.maxSpice !== undefined) {
      spiceFilter.$lte = options.maxSpice;
    }
    filter.spiceLevel = spiceFilter;
  }
  if (options?.vegOnly) {
    filter.vegType = "veg";
  }

  if (options?.nameRegex && options.unfilteredRestaurantIds?.length) {
    const matchedSet = new Set(options.unfilteredRestaurantIds);
    const otherIds = restaurantIds.filter((id) => !matchedSet.has(id));
    filter.$or = [
      { restaurantId: { $in: [...matchedSet] } },
      ...(otherIds.length > 0
        ? [{ restaurantId: { $in: otherIds }, name: options.nameRegex }]
        : []),
    ];
  } else {
    filter.restaurantId = { $in: [...restaurantIds] };
    if (options?.nameRegex) {
      filter.name = options.nameRegex;
    }
  }

  return DishModel.find(filter).sort({ rating: -1, price: 1 }).lean<DishDoc[]>();
}

export async function upsertDish(doc: DishDoc): Promise<void> {
  await DishModel.updateOne({ _id: doc._id }, { $set: doc }, { upsert: true });
}
