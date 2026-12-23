import mongoose, { Schema, type Model } from "mongoose";

export interface RestaurantDoc {
  _id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

const restaurantSchema = new Schema<RestaurantDoc>(
  {
    _id: { type: String, required: true },
    name: { type: String, required: true },
    city: { type: String, required: true, index: true },
    cuisine: { type: String, required: true },
    description: { type: String, required: true, select: false },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    rating: { type: Number, required: true },
    openHours: { type: String, required: true },
    isOpen: { type: Boolean, required: true },
    priceBand: { type: Number, required: true },
  },
  { collection: "restaurants", versionKey: false, _id: false },
);

export const RestaurantModel: Model<RestaurantDoc> =
  (mongoose.models.Restaurant as Model<RestaurantDoc> | undefined) ??
  mongoose.model<RestaurantDoc>("Restaurant", restaurantSchema);
