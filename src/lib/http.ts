import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/config/env";
import {
  getUserIdFromBearer,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  verifySessionJwt,
} from "@/domain/auth";
import { AppError, toPublicError } from "@/domain/errors";

export function errorResponse(error: unknown): NextResponse {
  const mapped = toPublicError(error);
  return NextResponse.json(mapped.body, { status: mapped.status });
}

export function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "local";
}

export async function readJsonBody(request: NextRequest): Promise<unknown> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Content-Type must be application/json.",
    );
  }

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new AppError("VALIDATION_ERROR", "Invalid JSON body.");
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AppError("VALIDATION_ERROR", "Request body must be a JSON object.");
  }

  return parsed;
}

export function isSameOriginRequest(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) {
    // Same-origin non-browser clients (e.g. curl) omit Origin.
    return true;
  }

  try {
    const requestOrigin = new URL(origin).origin;
    const urlOrigin = new URL(request.url).origin;
    if (requestOrigin === urlOrigin) {
      return true;
    }

    try {
      const appUrlOrigin = new URL(getEnv().APP_URL).origin;
      return requestOrigin === appUrlOrigin;
    } catch {
      return false;
    }
  } catch {
    return false;
  }
}

export async function requireAuth(
  request: NextRequest,
  options?: { stateChanging?: boolean },
): Promise<string> {
  const authHeader = request.headers.get("authorization");
  if (authHeader) {
    return getUserIdFromBearer(authHeader);
  }

  const cookieToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!cookieToken) {
    throw new AppError("UNAUTHORIZED", "Authentication required.");
  }

  if (options?.stateChanging && !isSameOriginRequest(request)) {
    throw new AppError(
      "UNAUTHORIZED",
      "Cross-origin state-changing cookie request rejected.",
    );
  }

  const userId = await verifySessionJwt(cookieToken);
  if (!userId) {
    throw new AppError("UNAUTHORIZED", "Invalid or expired session.");
  }

  return userId;
}

export function attachSessionCookie(
  response: NextResponse,
  sessionToken: string,
): void {
  response.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}
