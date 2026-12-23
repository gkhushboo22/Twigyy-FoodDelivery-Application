import type { ClientSession } from "mongoose";
import { CartModel, type CartDoc, type CartItemDoc } from "@/db/models/cart";

export async function findCartByUserId(
  userId: string,
  session?: ClientSession,
): Promise<CartDoc | null> {
  const query = CartModel.findOne({ userId });
  if (session) {
    query.session(session);
  }
  return query.lean<CartDoc | null>();
}

export async function saveCart(
  data: {
    userId: string;
    restaurantId: string | null;
    excludeAllergens: string[];
    items: CartItemDoc[];
  },
  session?: ClientSession,
): Promise<CartDoc> {
  const doc = await CartModel.findOneAndUpdate(
    { userId: data.userId },
    {
      $set: {
        restaurantId: data.restaurantId,
        excludeAllergens: data.excludeAllergens,
        items: data.items,
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true, session },
  ).lean<CartDoc>();
  return doc;
}

export async function clearCart(
  userId: string,
  session?: ClientSession,
): Promise<void> {
  await CartModel.findOneAndUpdate(
    { userId },
    {
      $set: {
        restaurantId: null,
        excludeAllergens: [],
        items: [],
      },
    },
    { session },
  );
}
