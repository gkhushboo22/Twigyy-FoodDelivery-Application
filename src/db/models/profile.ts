import mongoose, { Schema, type Model, type Types } from "mongoose";
import { CITIES, DIETS, type City, type Diet } from "@/domain/types";

export interface ProfileDoc {
  _id: Types.ObjectId;
  userId: string;
  diet: Diet;
  allergens: string[];
  budget: number;
  city: City;
  address: string;
  lat: number;
  lng: number;
  profileCompleted?: boolean;
}

const profileSchema = new Schema<ProfileDoc>(
  {
    userId: { type: String, required: true, unique: true },
    diet: { type: String, required: true, enum: DIETS },
    allergens: { type: [String], required: true, default: [] },
    budget: { type: Number, required: true, min: 1 },
    city: { type: String, required: true, enum: CITIES },
    address: { type: String, default: "" },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    profileCompleted: { type: Boolean, required: true, default: true },
  },
  { collection: "profiles", versionKey: false },
);

export const ProfileModel: Model<ProfileDoc> =
  (mongoose.models.Profile as Model<ProfileDoc> | undefined) ??
  mongoose.model<ProfileDoc>("Profile", profileSchema);
