import { NextResponse, type NextRequest } from "next/server";
import { AppError } from "@/domain/errors";
import {
  clearSessionCookie,
  errorResponse,
  isSameOriginRequest,
} from "@/lib/http";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    if (!isSameOriginRequest(request)) {
      throw new AppError("UNAUTHORIZED", "Cross-origin request rejected.");
    }
    const response = NextResponse.json({ ok: true });
    clearSessionCookie(response);
    return response;
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
