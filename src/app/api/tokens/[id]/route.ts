import { NextResponse, type NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { revokeUserToken } from "@/domain/auth";
import { errorResponse, requireAuth } from "@/lib/http";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request, { stateChanging: true });
    const { id } = await context.params;
    const token = await revokeUserToken(userId, id, new Date());
    return NextResponse.json({ token });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
