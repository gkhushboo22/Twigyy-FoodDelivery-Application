import fs from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { connectToDatabase } from "@/db/client";
import { ApiTokenModel } from "@/db/models/apiToken";
import { CartModel } from "@/db/models/cart";
import { ConfirmationModel } from "@/db/models/confirmation";
import { DishModel } from "@/db/models/dish";
import { OrderModel } from "@/db/models/order";
import { ProfileModel } from "@/db/models/profile";
import { RateLimitModel } from "@/db/models/rateLimit";
import { RestaurantModel } from "@/db/models/restaurant";
import { UserModel } from "@/db/models/user";
import { upsertProfile } from "@/db/queries/profiles";
import { upsertUserByEmail } from "@/db/queries/users";
import { computeCityCenter } from "@/domain/geo";
import { CITIES, VEG_TYPES, type City, type Diet } from "@/domain/types";

const rawRestaurantSchema = z.strictObject({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.enum(CITIES),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  rating: z.number().finite().min(0).max(5),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const rawDishSchema = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string().min(1)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().finite().min(0).max(5),
});

const DEMO_USERS: ReadonlyArray<{
  email: string;
  password: string;
  diet: Diet;
  allergens: string[];
  budget: number;
  city: City;
  address: string;
}> = [
  {
    email: "veg@demo.twiggy.local",
    password: "demo-password-veg",
    diet: "veg",
    allergens: [],
    budget: 500,
    city: "Bengaluru",
    address: "Indiranagar 100 Feet Road, Bengaluru",
  },
  {
    email: "jain@demo.twiggy.local",
    password: "demo-password-jain",
    diet: "jain",
    allergens: [],
    budget: 500,
    city: "Mumbai",
    address: "Andheri West, Mumbai",
  },
  {
    email: "peanut@demo.twiggy.local",
    password: "demo-password-peanut",
    diet: "veg",
    allergens: ["peanut"],
    budget: 600,
    city: "Bengaluru",
    address: "Koramangala 4th Block, Bengaluru",
  },
  {
    email: "nonveg@demo.twiggy.local",
    password: "demo-password-nonveg",
    diet: "nonveg",
    allergens: [],
    budget: 800,
    city: "Hyderabad",
    address: "Banjara Hills Road 12, Hyderabad",
  },
];

export interface SeedResult {
  restaurants: number;
  dishes: number;
  demoUsers: number;
}

export async function ensureIndexes(): Promise<void> {
  await Promise.all([
    UserModel.syncIndexes(),
    ProfileModel.syncIndexes(),
    ApiTokenModel.syncIndexes(),
    RestaurantModel.syncIndexes(),
    DishModel.syncIndexes(),
    CartModel.syncIndexes(),
    ConfirmationModel.syncIndexes(),
    OrderModel.syncIndexes(),
    RateLimitModel.syncIndexes(),
  ]);
}

export async function seedDatabase(options?: {
  uriOverride?: string;
  dataDir?: string;
  skipDemoUsers?: boolean;
}): Promise<SeedResult> {
  await connectToDatabase(options?.uriOverride);

  const dataDir = options?.dataDir ?? path.join(process.cwd(), "data");
  const [restaurantsRaw, dishesRaw] = await Promise.all([
    fs.readFile(path.join(dataDir, "restaurants.json"), "utf8"),
    fs.readFile(path.join(dataDir, "dishes.json"), "utf8"),
  ]);

  const restaurants = z.array(rawRestaurantSchema).parse(JSON.parse(restaurantsRaw));
  const dishes = z.array(rawDishSchema).parse(JSON.parse(dishesRaw));

  const restaurantOps = restaurants.map((r) => ({
    updateOne: {
      filter: { _id: r.id },
      update: {
        $set: {
          _id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          lat: r.lat,
          lng: r.lng,
          rating: r.rating,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
        },
      },
      upsert: true,
    },
  }));

  const dishOps = dishes.map((d) => ({
    updateOne: {
      filter: { _id: d.id },
      update: {
        $set: {
          _id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          spiceLevel: d.spice_level,
          allergens: d.allergens,
          price: d.price,
          prepMinutes: d.prep_minutes,
          rating: d.rating,
        },
      },
      upsert: true,
    },
  }));

  await RestaurantModel.bulkWrite(restaurantOps, { ordered: false });
  await DishModel.bulkWrite(dishOps, { ordered: false });
  await ensureIndexes();

  let demoUserCount = 0;
  if (!options?.skipDemoUsers) {
    const coordsByCity = new Map<City, Array<{ lat: number; lng: number }>>();
    for (const r of restaurants) {
      const list = coordsByCity.get(r.city) ?? [];
      list.push({ lat: r.lat, lng: r.lng });
      coordsByCity.set(r.city, list);
    }

    for (const demo of DEMO_USERS) {
      const passwordHash = await bcrypt.hash(demo.password, 10);
      const user = await upsertUserByEmail({
        email: demo.email,
        passwordHash,
      });
      const center = computeCityCenter(coordsByCity.get(demo.city) ?? []);
      await upsertProfile({
        userId: user._id.toString(),
        diet: demo.diet,
        allergens: demo.allergens,
        budget: demo.budget,
        city: demo.city,
        address: demo.address,
        lat: center.lat,
        lng: center.lng,
      });
      demoUserCount += 1;
    }
  }

  return {
    restaurants: await RestaurantModel.countDocuments(),
    dishes: await DishModel.countDocuments(),
    demoUsers: demoUserCount,
  };
}
