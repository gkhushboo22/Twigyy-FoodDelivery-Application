import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface CartItemDoc {
  dishId: string;
  quantity: number;
}

export interface CartDoc {
  _id: Types.ObjectId;
  userId: string;
  restaurantId: string | null;
  excludeAllergens: string[];
  items: CartItemDoc[];
}

const cartItemSchema = new Schema<CartItemDoc>(
  {
    dishId: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1, max: 50 },
  },
  { _id: false },
);

const cartSchema = new Schema<CartDoc>(
  {
    userId: { type: String, required: true, unique: true },
    restaurantId: { type: String, default: null },
    excludeAllergens: { type: [String], required: true, default: [] },
    items: { type: [cartItemSchema], required: true, default: [] },
  },
  { collection: "carts", versionKey: false },
);

export const CartModel: Model<CartDoc> =
  (mongoose.models.Cart as Model<CartDoc> | undefined) ??
  mongoose.model<CartDoc>("Cart", cartSchema);
