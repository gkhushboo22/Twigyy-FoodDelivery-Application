import { NextResponse, type NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { login } from "@/domain/auth";
import { AppError } from "@/domain/errors";
import { loginSchema, parseOrThrow } from "@/domain/validation";
import {
  attachSessionCookie,
  errorResponse,
  getClientIp,
  isSameOriginRequest,
  readJsonBody,
} from "@/lib/http";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    if (!isSameOriginRequest(request)) {
      throw new AppError("UNAUTHORIZED", "Cross-origin request rejected.");
    }
    await connectToDatabase();
    const body = await readJsonBody(request);
    const input = parseOrThrow(loginSchema, body);
    const result = await login(input, getClientIp(request), new Date());

    const response = NextResponse.json({
      userId: result.userId,
      email: result.email,
    });
    attachSessionCookie(response, result.sessionToken);
    return response;
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
