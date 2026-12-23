import { NextResponse, type NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { previewOrder } from "@/domain/confirm";
import { errorResponse, requireAuth } from "@/lib/http";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request, { stateChanging: true });
    const preview = await previewOrder(userId, new Date());
    return NextResponse.json(preview);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
