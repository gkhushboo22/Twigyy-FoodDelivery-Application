import type { ClientSession } from "mongoose";
import { ProfileModel, type ProfileDoc } from "@/db/models/profile";
import type { City, Diet } from "@/domain/types";

export async function findProfileByUserId(
  userId: string,
  session?: ClientSession,
): Promise<ProfileDoc | null> {
  const query = ProfileModel.findOne({ userId });
  if (session) {
    query.session(session);
  }
  return query.lean<ProfileDoc | null>();
}

export async function upsertProfile(data: {
  userId: string;
  diet: Diet;
  allergens: string[];
  budget: number;
  city: City;
  address: string;
  lat: number;
  lng: number;
  profileCompleted?: boolean;
}): Promise<ProfileDoc> {
  const doc = await ProfileModel.findOneAndUpdate(
    { userId: data.userId },
    {
      $set: {
        diet: data.diet,
        allergens: data.allergens,
        budget: data.budget,
        city: data.city,
        address: data.address,
        lat: data.lat,
        lng: data.lng,
        ...(data.profileCompleted !== undefined
          ? { profileCompleted: data.profileCompleted }
          : {}),
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true },
  ).lean<ProfileDoc>();
  return doc;
}
