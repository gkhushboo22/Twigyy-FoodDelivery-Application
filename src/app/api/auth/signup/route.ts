import { NextResponse, type NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { signup } from "@/domain/auth";
import { signupSchema, parseOrThrow } from "@/domain/validation";
import {
  attachSessionCookie,
  errorResponse,
  isSameOriginRequest,
  readJsonBody,
} from "@/lib/http";
import { AppError } from "@/domain/errors";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    if (!isSameOriginRequest(request)) {
      throw new AppError("UNAUTHORIZED", "Cross-origin request rejected.");
    }
    await connectToDatabase();
    const body = await readJsonBody(request);
    const input = parseOrThrow(signupSchema, body);
    const result = await signup(input);

    const response = NextResponse.json(
      {
        userId: result.userId,
        email: result.email,
        profile: result.profile,
      },
      { status: 201 },
    );
    attachSessionCookie(response, result.sessionToken);
    return response;
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
