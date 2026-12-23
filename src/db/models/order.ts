import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface OrderItemDoc {
  dishId: string;
  name: string;
  price: number;
  quantity: number;
}

export interface OrderDoc {
  _id: Types.ObjectId;
  userId: string;
  confirmationId: string;
  restaurantId: string;
  items: OrderItemDoc[];
  total: number;
  address: string;
  etaMinutes: number;
  placedAt: Date;
  cancelledAt: Date | null;
}

const orderItemSchema = new Schema<OrderItemDoc>(
  {
    dishId: { type: String, required: true },
    name: { type: String, required: true },
    price: { type: Number, required: true, min: 1 },
    quantity: { type: Number, required: true, min: 1, max: 50 },
  },
  { _id: false },
);

const orderSchema = new Schema<OrderDoc>(
  {
    userId: { type: String, required: true, index: true },
    confirmationId: { type: String, required: true, unique: true },
    restaurantId: { type: String, required: true },
    items: { type: [orderItemSchema], required: true },
    total: { type: Number, required: true, min: 1 },
    address: { type: String, required: true },
    etaMinutes: { type: Number, required: true, min: 1 },
    placedAt: { type: Date, required: true },
    cancelledAt: { type: Date, default: null },
  },
  { collection: "orders", versionKey: false },
);

export const OrderModel: Model<OrderDoc> =
  (mongoose.models.Order as Model<OrderDoc> | undefined) ??
  mongoose.model<OrderDoc>("Order", orderSchema);
