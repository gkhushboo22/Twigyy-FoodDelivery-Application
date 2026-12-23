import { NextResponse, type NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { createTokenForUser, listUserTokens } from "@/domain/auth";
import { createTokenSchema, parseOrThrow } from "@/domain/validation";
import {
  errorResponse,
  getClientIp,
  readJsonBody,
  requireAuth,
} from "@/lib/http";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request);
    const tokens = await listUserTokens(userId);
    return NextResponse.json({ tokens });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request, { stateChanging: true });
    const body = await readJsonBody(request);
    const input = parseOrThrow(createTokenSchema, body);
    const result = await createTokenForUser(
      userId,
      input,
      getClientIp(request),
      new Date(),
    );
    return NextResponse.json(result, { status: 201 });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
