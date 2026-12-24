import { NextResponse, type NextRequest } from "next/server";
import { deleteConversationForUser } from "@/agent/memory";
import { connectToDatabase } from "@/db/client";
import { errorResponse, requireAuth } from "@/lib/http";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request, { stateChanging: true });
    const { id } = await context.params;
    await deleteConversationForUser(userId, id);
    return NextResponse.json({ deleted: true, id });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
