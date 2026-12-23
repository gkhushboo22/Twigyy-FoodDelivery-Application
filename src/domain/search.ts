import { findCartByUserId } from "@/db/queries/carts";
import {
  findDishesByRestaurantId,
  findDishesByRestaurantIds,
} from "@/db/queries/dishes";
import { findProfileByUserId } from "@/db/queries/profiles";
import {
  findRestaurantById,
  findRestaurantsByCity,
} from "@/db/queries/restaurants";
import { AppError } from "@/domain/errors";
import { calculateEtaMinutes } from "@/domain/geo";
import { getRestaurantOpenState, isWithinOpenHours } from "@/domain/hours";
import {
  toDishRecord,
  toPublicDish,
  toPublicRestaurant,
} from "@/domain/mappers";
import {
  escapeRegex,
  evaluateDishSafety,
  mergeAllergens,
} from "@/domain/rules";
import type {
  MenuDish,
  PublicRestaurant,
  RestaurantSearchResult,
} from "@/domain/types";
import { parseOrThrow, searchFiltersSchema, type SearchFilters } from "@/domain/validation";

const MAX_RESTAURANTS = 10;
const MAX_DISHES_PER_RESTAURANT = 3;

export async function searchRestaurants(
  userId: string,
  rawFilters: SearchFilters,
  now: Date,
): Promise<RestaurantSearchResult[]> {
  const filters = parseOrThrow(searchFiltersSchema, rawFilters);

  const [profile, cart] = await Promise.all([
    findProfileByUserId(userId),
    findCartByUserId(userId),
  ]);

  if (!profile) {
    throw new AppError("NOT_FOUND", "User profile not found.");
  }

  const userCoords = { lat: profile.lat, lng: profile.lng };
  const blockedAllergens = mergeAllergens(
    profile.allergens,
    cart?.excludeAllergens ?? [],
    filters.excludeAllergens ?? [],
  );

  // Query 1: open-flagged restaurants in the user's city.
  const cuisineRegex = filters.cuisine
    ? new RegExp(escapeRegex(filters.cuisine), "i")
    : undefined;

  const candidateRestaurants = await findRestaurantsByCity(profile.city, {
    onlyOpenFlag: true,
    cuisineRegex,
    minRating: filters.minRating,
  });

  const openRestaurants = candidateRestaurants.filter((restaurant) =>
    isWithinOpenHours(restaurant.openHours, now),
  );

  if (openRestaurants.length === 0) {
    return [];
  }

  const restaurantIds = openRestaurants.map((r) => r._id);

  // Query 2: dishes for those open restaurants (match restaurant name OR dish name).
  const queryRegex = filters.query
    ? new RegExp(escapeRegex(filters.query), "i")
    : undefined;
  const nameMatchedRestaurantIds = queryRegex
    ? openRestaurants
        .filter((restaurant) => queryRegex.test(restaurant.name))
        .map((restaurant) => restaurant._id)
    : [];

  const rawDishes = await findDishesByRestaurantIds(restaurantIds, {
    maxPrice: filters.maxPrice,
    minSpice: filters.minSpice,
    maxSpice: filters.maxSpice,
    vegOnly: filters.vegOnly,
    nameRegex: queryRegex,
    unfilteredRestaurantIds: nameMatchedRestaurantIds,
  });

  const dishesByRestaurant = new Map<string, ReturnType<typeof toPublicDish>[]>();

  for (const rawDish of rawDishes) {
    const dish = toDishRecord(rawDish);
    const safety = evaluateDishSafety(dish, profile.diet, blockedAllergens);
    if (!safety.allowed) {
      continue;
    }

    const list = dishesByRestaurant.get(dish.restaurantId) ?? [];
    list.push(toPublicDish(dish));
    dishesByRestaurant.set(dish.restaurantId, list);
  }

  const results: RestaurantSearchResult[] = [];

  for (const restaurantDoc of openRestaurants) {
    const publicRestaurant = toPublicRestaurant(restaurantDoc);
    const matchingDishes = dishesByRestaurant.get(publicRestaurant.id);
    if (!matchingDishes || matchingDishes.length === 0) {
      continue;
    }

    matchingDishes.sort(
      (a, b) =>
        b.rating - a.rating ||
        a.price - b.price ||
        a.id.localeCompare(b.id),
    );

    // Filter dishes individually by maxEtaMinutes when requested.
    const etaFilteredDishes =
      filters.maxEtaMinutes !== undefined
        ? matchingDishes.filter(
            (dish) =>
              calculateEtaMinutes(
                dish.prepMinutes,
                { lat: publicRestaurant.lat, lng: publicRestaurant.lng },
                userCoords,
              ) <= filters.maxEtaMinutes!,
          )
        : matchingDishes;

    if (etaFilteredDishes.length === 0) {
      continue;
    }

    const topDishes = etaFilteredDishes.slice(0, MAX_DISHES_PER_RESTAURANT);
    const representativePrep = Math.min(...topDishes.map((d) => d.prepMinutes));
    const etaMinutes = calculateEtaMinutes(
      representativePrep,
      { lat: publicRestaurant.lat, lng: publicRestaurant.lng },
      userCoords,
    );

    results.push({
      ...publicRestaurant,
      etaMinutes,
      dishes: topDishes,
    });
  }

  results.sort(
    (a, b) =>
      b.rating - a.rating ||
      a.etaMinutes - b.etaMinutes ||
      a.id.localeCompare(b.id),
  );

  return results.slice(0, MAX_RESTAURANTS);
}

export interface MenuResult {
  restaurant: PublicRestaurant;
  open: boolean;
  opensAt: string;
  openReason: string | null;
  dishes: MenuDish[];
}

export async function getMenu(
  userId: string,
  restaurantId: string,
  now: Date,
): Promise<MenuResult> {
  const [profile, cart, restaurantDoc] = await Promise.all([
    findProfileByUserId(userId),
    findCartByUserId(userId),
    findRestaurantById(restaurantId),
  ]);

  if (!profile) {
    throw new AppError("NOT_FOUND", "User profile not found.");
  }

  if (!restaurantDoc) {
    throw new AppError("NOT_FOUND", `Restaurant "${restaurantId}" not found.`);
  }

  const blockedAllergens = mergeAllergens(
    profile.allergens,
    cart?.excludeAllergens ?? [],
  );

  const openState = getRestaurantOpenState(restaurantDoc, now);
  const rawDishes = await findDishesByRestaurantId(restaurantId);

  const dishes: MenuDish[] = rawDishes.map((rawDish) => {
    const dish = toDishRecord(rawDish);
    const safety = evaluateDishSafety(dish, profile.diet, blockedAllergens);
    return {
      ...toPublicDish(dish),
      allowed: safety.allowed,
      reason: safety.reason,
    };
  });

  return {
    restaurant: toPublicRestaurant(restaurantDoc),
    open: openState.open,
    opensAt: openState.opensAt,
    openReason: openState.reason,
    dishes,
  };
}
