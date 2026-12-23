import { NextResponse, type NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { createEvalToken } from "@/domain/auth";
import { evalTokenSchema, parseOrThrow } from "@/domain/validation";
import { errorResponse, getClientIp, readJsonBody } from "@/lib/http";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const body = await readJsonBody(request);
    const input = parseOrThrow(evalTokenSchema, body);
    const result = await createEvalToken(
      input,
      getClientIp(request),
      new Date(),
    );
    return NextResponse.json({ token: result.token });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
