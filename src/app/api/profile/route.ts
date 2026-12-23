import { NextResponse, type NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { getProfile, updateProfile } from "@/domain/auth";
import { parseOrThrow, profileUpdateSchema } from "@/domain/validation";
import { errorResponse, readJsonBody, requireAuth } from "@/lib/http";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request);
    const profile = await getProfile(userId);
    return NextResponse.json(profile);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

async function handleUpdate(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request, { stateChanging: true });
    const body = await readJsonBody(request);
    const input = parseOrThrow(profileUpdateSchema, body);
    const profile = await updateProfile(userId, input);
    return NextResponse.json(profile);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export const PATCH = handleUpdate;
export const PUT = handleUpdate;
