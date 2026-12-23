import { NextResponse, type NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { trackOrder } from "@/domain/orders";
import { errorResponse, requireAuth } from "@/lib/http";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request);
    const { id } = await context.params;
    const order = await trackOrder(userId, id, new Date());
    return NextResponse.json(order);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
