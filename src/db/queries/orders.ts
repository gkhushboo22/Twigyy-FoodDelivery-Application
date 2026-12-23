import mongoose, { type ClientSession } from "mongoose";
import { OrderModel, type OrderDoc, type OrderItemDoc } from "@/db/models/order";

export async function createOrder(
  data: {
    userId: string;
    confirmationId: string;
    restaurantId: string;
    items: OrderItemDoc[];
    total: number;
    address: string;
    etaMinutes: number;
    placedAt: Date;
  },
  session: ClientSession,
): Promise<OrderDoc> {
  const docs = await OrderModel.create(
    [
      {
        userId: data.userId,
        confirmationId: data.confirmationId,
        restaurantId: data.restaurantId,
        items: data.items,
        total: data.total,
        address: data.address,
        etaMinutes: data.etaMinutes,
        placedAt: data.placedAt,
        cancelledAt: null,
      },
    ],
    { session },
  );
  const created = docs[0];
  if (!created) {
    throw new Error("Order creation did not return a document.");
  }
  return created.toObject();
}

export async function findOrderByIdAndUserId(
  orderId: string,
  userId: string,
): Promise<OrderDoc | null> {
  if (!mongoose.isValidObjectId(orderId)) {
    return null;
  }
  return OrderModel.findOne({ _id: orderId, userId }).lean<OrderDoc | null>();
}

export async function findLatestOrderByUserId(
  userId: string,
): Promise<OrderDoc | null> {
  return OrderModel.findOne({ userId })
    .sort({ placedAt: -1 })
    .lean<OrderDoc | null>();
}

export async function listOrdersByUserId(userId: string): Promise<OrderDoc[]> {
  return OrderModel.find({ userId })
    .sort({ placedAt: -1 })
    .lean<OrderDoc[]>();
}

export async function cancelOrderAtomic(
  orderId: string,
  userId: string,
  now: Date,
  earliestCancellablePlacedAt: Date,
): Promise<OrderDoc | null> {
  if (!mongoose.isValidObjectId(orderId)) {
    return null;
  }
  return OrderModel.findOneAndUpdate(
    {
      _id: orderId,
      userId,
      cancelledAt: null,
      placedAt: { $gt: earliestCancellablePlacedAt },
    },
    { $set: { cancelledAt: now } },
    { returnDocument: "after" },
  ).lean<OrderDoc | null>();
}
