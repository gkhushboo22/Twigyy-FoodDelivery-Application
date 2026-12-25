import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import { getEnv } from "@/config/env";
import {
  createApiToken,
  findActiveApiTokenByHash,
  listApiTokensByUserId,
  revokeApiToken,
} from "@/db/queries/apiTokens";
import { findProfileByUserId, upsertProfile } from "@/db/queries/profiles";
import { incrementRateLimit } from "@/db/queries/rateLimits";
import { findRestaurantCoordsByCity } from "@/db/queries/restaurants";
import { createUser, findUserByEmail } from "@/db/queries/users";
import { AppError } from "@/domain/errors";
import { computeCityCenter, normalizeCity } from "@/domain/geo";
import { toProfileData } from "@/domain/mappers";
import { normalizeAllergenList } from "@/domain/rules";
import type { City, ProfileData } from "@/domain/types";
import {
  createTokenSchema,
  evalTokenSchema,
  loginSchema,
  parseOrThrow,
  profileUpdateSchema,
  signupSchema,
  type CreateTokenInput,
  type EvalTokenInput,
  type LoginInput,
  type ProfileUpdateInput,
  type SignupInput,
} from "@/domain/validation";

export const SESSION_COOKIE_NAME = "twiggy_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const RATE_LIMIT_WINDOW_MS = 60_000;
const LOGIN_LIMIT_PER_MIN = 20;
const TOKEN_LIMIT_PER_MIN = 60;
const BCRYPT_ROUNDS = 10;

// Precomputed dummy hash for constant-time failure when email does not exist.
const DUMMY_PASSWORD_HASH =
  "$2b$10$CwTycUXWue0Thq9StjUM0uJ8u3fF0F/1rB5c1eB5wK6y4X4L0k4rK";

function getJwtSecretBytes(): Uint8Array {
  return new TextEncoder().encode(getEnv().SESSION_SECRET);
}

export function hashBearerToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateBearerToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export async function signSessionJwt(userId: string): Promise<string> {
  return new SignJWT({ sub: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(getJwtSecretBytes());
}

export async function verifySessionJwt(token: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecretBytes(), {
      algorithms: ["HS256"],
    });
    if (typeof payload.sub !== "string" || payload.sub.length === 0) {
      return null;
    }
    return payload.sub;
  } catch {
    return null;
  }
}

export async function getUserIdFromBearer(
  authorizationHeader: string | null | undefined,
): Promise<string> {
  if (!authorizationHeader) {
    throw new AppError("UNAUTHORIZED", "Missing bearer token.");
  }

  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  if (!match || !match[1]) {
    throw new AppError("UNAUTHORIZED", "Invalid Authorization header format.");
  }

  const tokenHash = hashBearerToken(match[1]);
  const tokenDoc = await findActiveApiTokenByHash(tokenHash);
  if (!tokenDoc) {
    throw new AppError("UNAUTHORIZED", "Invalid or revoked API token.");
  }

  return tokenDoc.userId;
}

export async function enforceRateLimit(
  scope: string,
  identifier: string,
  maxRequests: number,
  now: Date,
  windowMs = RATE_LIMIT_WINDOW_MS,
): Promise<void> {
  const safeId = identifier.trim().slice(0, 100) || "unknown";
  const count = await incrementRateLimit(`${scope}:${safeId}`, windowMs, now);
  if (count > maxRequests) {
    throw new AppError(
      "RATE_LIMITED",
      "Too many requests. Please try again shortly.",
    );
  }
}

async function resolveCoordinates(
  city: City,
  lat: number | undefined,
  lng: number | undefined,
): Promise<{ lat: number; lng: number }> {
  const hasLat = lat !== undefined;
  const hasLng = lng !== undefined;

  if (hasLat !== hasLng) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Both lat and lng must be provided together.",
    );
  }

  if (hasLat && hasLng) {
    return { lat, lng };
  }

  const cityCoords = await findRestaurantCoordsByCity(city);
  return computeCityCenter(cityCoords);
}

export async function signup(
  rawInput: SignupInput,
): Promise<{
  userId: string;
  email: string;
  profile: ProfileData;
  sessionToken: string;
}> {
  const input = parseOrThrow(signupSchema, rawInput);
  const email = input.email.trim().toLowerCase();

  const existing = await findUserByEmail(email);
  if (existing) {
    throw new AppError(
      "CONFLICT",
      "An account with this email already exists.",
    );
  }

  const city = normalizeCity(input.city ?? "Bengaluru");
  const coords = await resolveCoordinates(city, input.lat, input.lng);
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  let userDoc;
  try {
    userDoc = await createUser({ email, passwordHash });
  } catch (error: unknown) {
    if (
      error &&
      typeof error === "object" &&
      (error as { code?: number }).code === 11000
    ) {
      throw new AppError(
        "CONFLICT",
        "An account with this email already exists.",
      );
    }
    throw error;
  }

  const userId = userDoc._id.toString();
  const isCompletedSignup = input.diet !== undefined;
  const profileDoc = await upsertProfile({
    userId,
    diet: input.diet ?? "veg",
    allergens: normalizeAllergenList(input.allergens ?? []),
    budget: input.budget ?? 500,
    city,
    address: input.address ?? (isCompletedSignup ? `${city} city centre` : ""),
    lat: coords.lat,
    lng: coords.lng,
    profileCompleted: isCompletedSignup,
  });

  const sessionToken = await signSessionJwt(userId);
  return {
    userId,
    email,
    profile: toProfileData(profileDoc),
    sessionToken,
  };
}

export async function login(
  rawInput: LoginInput,
  ip: string,
  now: Date,
): Promise<{
  userId: string;
  email: string;
  sessionToken: string;
}> {
  await enforceRateLimit("login", ip, LOGIN_LIMIT_PER_MIN, now);
  const input = parseOrThrow(loginSchema, rawInput);
  const email = input.email.trim().toLowerCase();

  const userDoc = await findUserByEmail(email);
  if (!userDoc) {
    await bcrypt.compare(input.password, DUMMY_PASSWORD_HASH);
    throw new AppError("UNAUTHORIZED", "Invalid email or password.");
  }

  const matches = await bcrypt.compare(input.password, userDoc.passwordHash);
  if (!matches) {
    throw new AppError("UNAUTHORIZED", "Invalid email or password.");
  }

  const userId = userDoc._id.toString();
  const sessionToken = await signSessionJwt(userId);
  return { userId, email, sessionToken };
}

export async function getProfile(userId: string): Promise<ProfileData> {
  const profile = await findProfileByUserId(userId);
  if (!profile) {
    throw new AppError("NOT_FOUND", "User profile not found.");
  }
  return toProfileData(profile);
}

export async function updateProfile(
  userId: string,
  rawInput: ProfileUpdateInput,
): Promise<ProfileData> {
  const input = parseOrThrow(profileUpdateSchema, rawInput);
  const existing = await findProfileByUserId(userId);
  if (!existing) {
    throw new AppError("NOT_FOUND", "User profile not found.");
  }

  const nextCity =
    input.city !== undefined ? normalizeCity(input.city) : existing.city;

  const hasExplicitCoords = input.lat !== undefined || input.lng !== undefined;
  let nextCoords: { lat: number; lng: number };
  if (hasExplicitCoords) {
    nextCoords = await resolveCoordinates(nextCity, input.lat, input.lng);
  } else if (nextCity !== existing.city) {
    nextCoords = await resolveCoordinates(nextCity, undefined, undefined);
  } else {
    nextCoords = { lat: existing.lat, lng: existing.lng };
  }

  const nextAddress = (input.address ?? existing.address).trim();
  const wasCompleted = existing.profileCompleted !== false;
  if (!wasCompleted && !nextAddress) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Please enter your delivery address to complete your profile.",
    );
  }

  const updated = await upsertProfile({
    userId,
    diet: input.diet ?? existing.diet,
    allergens:
      input.allergens !== undefined
        ? normalizeAllergenList(input.allergens)
        : existing.allergens,
    budget: input.budget ?? existing.budget,
    city: nextCity,
    address: nextAddress,
    lat: nextCoords.lat,
    lng: nextCoords.lng,
    profileCompleted: wasCompleted || nextAddress.length > 0,
  });

  return toProfileData(updated);
}

export interface ApiTokenPublic {
  id: string;
  label: string;
  createdAt: string;
  revokedAt: string | null;
}

export async function createTokenForUser(
  userId: string,
  rawInput: CreateTokenInput,
  ip: string,
  now: Date,
): Promise<{ token: string; info: ApiTokenPublic }> {
  await enforceRateLimit("token", ip, TOKEN_LIMIT_PER_MIN, now);
  const input = parseOrThrow(createTokenSchema, rawInput);
  const rawToken = generateBearerToken();
  const tokenHash = hashBearerToken(rawToken);

  const doc = await createApiToken({
    userId,
    tokenHash,
    label: input.label,
  });

  return {
    token: rawToken,
    info: {
      id: doc._id.toString(),
      label: doc.label,
      createdAt: doc.createdAt.toISOString(),
      revokedAt: doc.revokedAt ? doc.revokedAt.toISOString() : null,
    },
  };
}

export async function listUserTokens(userId: string): Promise<ApiTokenPublic[]> {
  const docs = await listApiTokensByUserId(userId);
  return docs.map((doc) => ({
    id: doc._id.toString(),
    label: doc.label,
    createdAt: doc.createdAt.toISOString(),
    revokedAt: doc.revokedAt ? doc.revokedAt.toISOString() : null,
  }));
}

export async function revokeUserToken(
  userId: string,
  tokenId: string,
  now: Date,
): Promise<ApiTokenPublic> {
  if (!/^[a-f0-9]{24}$/i.test(tokenId)) {
    throw new AppError("NOT_FOUND", "API token not found.");
  }
  const doc = await revokeApiToken(userId, tokenId, now);
  if (!doc) {
    throw new AppError("NOT_FOUND", "API token not found.");
  }
  return {
    id: doc._id.toString(),
    label: doc.label,
    createdAt: doc.createdAt.toISOString(),
    revokedAt: doc.revokedAt ? doc.revokedAt.toISOString() : null,
  };
}

export async function createEvalToken(
  rawInput: EvalTokenInput,
  ip: string,
  now: Date,
): Promise<{ token: string }> {
  await enforceRateLimit("eval_token", ip, TOKEN_LIMIT_PER_MIN, now);
  const input = parseOrThrow(evalTokenSchema, rawInput);
  const city = normalizeCity(input.city);
  const coords = await resolveCoordinates(city, undefined, undefined);

  const syntheticEmail = `eval-${crypto.randomUUID()}@eval.twiggy.local`;
  const randomPasswordHash = await bcrypt.hash(
    crypto.randomBytes(24).toString("hex"),
    4,
  );
  const userDoc = await createUser({
    email: syntheticEmail,
    passwordHash: randomPasswordHash,
  });

  const userId = userDoc._id.toString();
  await upsertProfile({
    userId,
    diet: input.diet,
    allergens: normalizeAllergenList(input.allergens),
    budget: input.budget,
    city,
    address: `${city} city centre`,
    lat: coords.lat,
    lng: coords.lng,
    profileCompleted: true,
  });

  const rawToken = generateBearerToken();
  const tokenHash = hashBearerToken(rawToken);
  await createApiToken({
    userId,
    tokenHash,
    label: "eval",
  });

  return { token: rawToken };
}
