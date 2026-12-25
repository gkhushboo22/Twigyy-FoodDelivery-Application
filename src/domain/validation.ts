import { z } from "zod";
import { AppError } from "@/domain/errors";
import { CART_MODES, DIETS } from "@/domain/types";

const allergenItemSchema = z.string().trim().min(1).max(40);
const allergenListSchema = z.array(allergenItemSchema).max(30);

export const searchFiltersSchema = z.strictObject({
  query: z.string().trim().max(100).optional(),
  cuisine: z.string().trim().max(60).optional(),
  vegOnly: z.boolean().optional(),
  maxPrice: z.number().int().positive().max(100_000).optional(),
  minRating: z.number().finite().min(0).max(5).optional(),
  maxEtaMinutes: z.number().int().positive().max(300).optional(),
  minSpice: z.number().int().min(0).max(5).optional(),
  maxSpice: z.number().int().min(0).max(5).optional(),
  excludeAllergens: allergenListSchema.optional(),
});

export const addToCartSchema = z.strictObject({
  dishId: z.string().trim().min(1).max(20),
  quantity: z.number().int().min(0).max(50).optional(),
  mode: z.enum(CART_MODES),
  replaceCart: z.boolean().optional(),
  excludeAllergens: allergenListSchema.optional(),
});

export const placeOrderSchema = z.strictObject({
  confirmationId: z.string().trim().min(1).max(128),
  acknowledgeLargeOrder: z.boolean().optional(),
});

export const signupSchema = z.strictObject({
  email: z.email().trim().max(254),
  password: z
    .string()
    .min(9, "Password must be more than 8 characters.")
    .max(128),
  diet: z.enum(DIETS).optional(),
  allergens: allergenListSchema.optional(),
  budget: z.number().int().positive().max(100_000).optional(),
  city: z.string().trim().min(1).max(40).optional(),
  address: z.string().trim().max(200).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
});

export const loginSchema = z.strictObject({
  email: z.email().trim().max(254),
  password: z.string().min(1).max(128),
});

export const profileUpdateSchema = z.strictObject({
  diet: z.enum(DIETS).optional(),
  allergens: allergenListSchema.optional(),
  budget: z.number().int().positive().max(100_000).optional(),
  city: z.string().trim().min(1).max(40).optional(),
  address: z.string().trim().max(200).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
});

export const evalTokenSchema = z.strictObject({
  diet: z.enum(DIETS),
  allergens: allergenListSchema.default([]),
  city: z.string().trim().min(1).max(40),
  budget: z.number().int().positive().max(100_000).default(500),
});

export const createTokenSchema = z.strictObject({
  label: z.string().trim().min(1).max(60).default("api-token"),
});

export function parseOrThrow<T extends z.ZodType>(
  schema: T,
  input: unknown,
): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new AppError("VALIDATION_ERROR", "Invalid request input.", {
      issues: details,
    });
  }
  return result.data;
}

export function parseSearchQueryParams(
  searchParams: URLSearchParams,
): z.infer<typeof searchFiltersSchema> {
  const allowedKeys = new Set([
    "query",
    "cuisine",
    "vegOnly",
    "maxPrice",
    "minRating",
    "maxEtaMinutes",
    "minSpice",
    "maxSpice",
    "excludeAllergens",
  ]);

  for (const key of searchParams.keys()) {
    if (!allowedKeys.has(key)) {
      throw new AppError(
        "VALIDATION_ERROR",
        `Unknown query parameter: "${key}".`,
      );
    }
  }

  const raw: Record<string, unknown> = {};

  const query = searchParams.get("query");
  if (query !== null) raw.query = query;

  const cuisine = searchParams.get("cuisine");
  if (cuisine !== null) raw.cuisine = cuisine;

  const vegOnly = searchParams.get("vegOnly");
  if (vegOnly !== null) {
    if (vegOnly === "true") raw.vegOnly = true;
    else if (vegOnly === "false") raw.vegOnly = false;
    else {
      throw new AppError(
        "VALIDATION_ERROR",
        'vegOnly must be "true" or "false".',
      );
    }
  }

  const parseNumberParam = (name: string): number | undefined => {
    const val = searchParams.get(name);
    if (val === null) return undefined;
    if (val.trim() === "") {
      throw new AppError("VALIDATION_ERROR", `${name} must be a valid number.`);
    }
    const num = Number(val);
    if (!Number.isFinite(num)) {
      throw new AppError("VALIDATION_ERROR", `${name} must be a valid number.`);
    }
    return num;
  };

  const maxPrice = parseNumberParam("maxPrice");
  if (maxPrice !== undefined) raw.maxPrice = maxPrice;

  const minRating = parseNumberParam("minRating");
  if (minRating !== undefined) raw.minRating = minRating;

  const maxEtaMinutes = parseNumberParam("maxEtaMinutes");
  if (maxEtaMinutes !== undefined) raw.maxEtaMinutes = maxEtaMinutes;

  const minSpice = parseNumberParam("minSpice");
  if (minSpice !== undefined) raw.minSpice = minSpice;

  const maxSpice = parseNumberParam("maxSpice");
  if (maxSpice !== undefined) raw.maxSpice = maxSpice;

  const excludeAllergens = searchParams.getAll("excludeAllergens");
  if (excludeAllergens.length > 0) {
    raw.excludeAllergens = excludeAllergens
      .flatMap((entry) => entry.split(","))
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }

  return parseOrThrow(searchFiltersSchema, raw);
}

export type SearchFilters = z.infer<typeof searchFiltersSchema>;
export type AddToCartInput = z.infer<typeof addToCartSchema>;
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;
export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;
export type EvalTokenInput = z.infer<typeof evalTokenSchema>;
export type CreateTokenInput = z.infer<typeof createTokenSchema>;
