import { findRestaurantById } from "@/db/queries/restaurants";
import { listOrders } from "@/domain/orders";

export interface UsualDishSummary {
  dish_id: string;
  name: string;
  restaurant_id: string;
  restaurant_name: string;
  order_count: number;
  last_price: number;
  last_ordered_at: string;
}

export interface PastOrderSummary {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: string;
  total: number;
  placed_at: string;
  items: Array<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
  }>;
}

export interface UserUsualOrdersResult {
  top_dishes: UsualDishSummary[];
  recent_orders: PastOrderSummary[];
  note: string;
}

/**
 * Read-only helper exposing THIS user's past orders so Genie can answer "my usual" /
 * "order what I had last time". Does NOT add to cart or bypass diet, allergen, hours,
 * or confirmation checks — Genie must still call add_to_cart + preview_order.
 */
export async function getUserUsualOrders(
  userId: string,
  now: Date,
): Promise<UserUsualOrdersResult> {
  const orders = await listOrders(userId, now);
  if (orders.length === 0) {
    return {
      top_dishes: [],
      recent_orders: [],
      note: "No past orders found for this user yet.",
    };
  }

  const restaurantIds = [...new Set(orders.map((o) => o.restaurantId))];
  const restaurantNameMap = new Map<string, string>();
  for (const rId of restaurantIds) {
    const r = await findRestaurantById(rId);
    if (r) {
      restaurantNameMap.set(rId, r.name);
    }
  }

  const dishStats = new Map<string, UsualDishSummary>();
  for (const order of orders) {
    const restaurantName =
      restaurantNameMap.get(order.restaurantId) ?? order.restaurantId;
    for (const item of order.items) {
      const key = `${order.restaurantId}:${item.dishId}`;
      const existing = dishStats.get(key);
      if (existing) {
        existing.order_count += 1;
      } else {
        dishStats.set(key, {
          dish_id: item.dishId,
          name: item.name,
          restaurant_id: order.restaurantId,
          restaurant_name: restaurantName,
          order_count: 1,
          last_price: item.price,
          last_ordered_at: order.placedAt,
        });
      }
    }
  }

  const topDishes = [...dishStats.values()]
    .sort((a, b) => {
      if (b.order_count !== a.order_count) {
        return b.order_count - a.order_count;
      }
      return b.last_ordered_at.localeCompare(a.last_ordered_at);
    })
    .slice(0, 5);

  const recentOrders: PastOrderSummary[] = orders.slice(0, 5).map((order) => ({
    order_id: order.id,
    restaurant_id: order.restaurantId,
    restaurant_name:
      restaurantNameMap.get(order.restaurantId) ?? order.restaurantId,
    status: order.status,
    total: order.total,
    placed_at: order.placedAt,
    items: order.items.map((item) => ({
      dish_id: item.dishId,
      name: item.name,
      quantity: item.quantity,
      unit_price: item.price,
    })),
  }));

  return {
    top_dishes: topDishes,
    recent_orders: recentOrders,
    note: "Safety rules (diet, allergens, opening hours, price) and confirmation gate still apply before ordering any past dish.",
  };
}
