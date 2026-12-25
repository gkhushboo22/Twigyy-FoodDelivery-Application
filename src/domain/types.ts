export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const KNOWN_ALLERGENS = [
  "dairy",
  "gluten",
  "soy",
  "peanut",
  "tree_nut",
  "egg",
  "shellfish",
] as const;
export type KnownAllergen = (typeof KNOWN_ALLERGENS)[number];

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;
export type City = (typeof CITIES)[number];

export const CART_MODES = ["add", "set", "remove"] as const;
export type CartMode = (typeof CART_MODES)[number];

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ERROR_CODES = [
  "ALLERGEN_BLOCKED",
  "DIET_BLOCKED",
  "RESTAURANT_CLOSED",
  "DIFFERENT_RESTAURANT",
  "CART_EMPTY",
  "CONFIRMATION_INVALID",
  "CONFIRMATION_EXPIRED",
  "CART_CHANGED",
  "LARGE_ORDER_NOT_ACKNOWLEDGED",
  "CANNOT_CANCEL",
  "NOT_FOUND",
  "UNAUTHORIZED",
  "VALIDATION_ERROR",
  "CONFLICT",
  "RATE_LIMITED",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface PublicRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface DishRecord {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface PublicDish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface MenuDish extends PublicDish {
  allowed: boolean;
  reason: string | null;
}

export interface RestaurantSearchResult extends PublicRestaurant {
  etaMinutes: number;
  dishes: PublicDish[];
}

export interface ProfileData {
  userId: string;
  diet: Diet;
  allergens: string[];
  budget: number;
  city: City;
  address: string;
  lat: number;
  lng: number;
  profileCompleted: boolean;
}

export interface CartItemView {
  dishId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  prepMinutes: number;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: string[];
}

export interface CartView {
  restaurantId: string | null;
  restaurantName: string | null;
  excludeAllergens: string[];
  items: CartItemView[];
  total: number;
  etaMinutes: number | null;
  warnings: string[];
  removedItems: Array<{ dishId: string; name: string; reason: string }>;
}

export interface OrderItemSnapshot {
  dishId: string;
  name: string;
  price: number;
  quantity: number;
}

export interface OrderPreviewResult {
  confirmationId: string;
  expiresAt: string;
  restaurantId: string;
  restaurantName: string;
  items: Array<{
    dishId: string;
    name: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;
  total: number;
  address: string;
  etaMinutes: number;
  warnings: string[];
  requiresLargeOrderConfirmation: boolean;
}

export interface OrderTimelineEntry {
  status: Exclude<OrderStatus, "CANCELLED">;
  at: string;
  completed: boolean;
}

export interface OrderView {
  id: string;
  confirmationId: string;
  restaurantId: string;
  items: OrderItemSnapshot[];
  total: number;
  address: string;
  etaMinutes: number;
  status: OrderStatus;
  placedAt: string;
  cancelledAt: string | null;
  timeline: OrderTimelineEntry[];
}
