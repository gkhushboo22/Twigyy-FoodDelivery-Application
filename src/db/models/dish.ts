import mongoose, { Schema, type Model } from "mongoose";
import { VEG_TYPES, type VegType } from "@/domain/types";

export interface DishDoc {
  _id: string;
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

const dishSchema = new Schema<DishDoc>(
  {
    _id: { type: String, required: true },
    restaurantId: { type: String, required: true, index: true },
    name: { type: String, required: true },
    vegType: { type: String, required: true, enum: VEG_TYPES },
    jainFriendly: { type: Boolean, required: true },
    spiceLevel: { type: Number, required: true, min: 0, max: 5 },
    allergens: { type: [String], required: true, default: [] },
    price: { type: Number, required: true, min: 1 },
    prepMinutes: { type: Number, required: true, min: 1 },
    rating: { type: Number, required: true },
  },
  { collection: "dishes", versionKey: false, _id: false },
);

export const DishModel: Model<DishDoc> =
  (mongoose.models.Dish as Model<DishDoc> | undefined) ??
  mongoose.model<DishDoc>("Dish", dishSchema);
