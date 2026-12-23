import { NextResponse, type NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { listOrders, placeOrder } from "@/domain/orders";
import { parseOrThrow, placeOrderSchema } from "@/domain/validation";
import { errorResponse, readJsonBody, requireAuth } from "@/lib/http";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request);
    const orders = await listOrders(userId, new Date());
    return NextResponse.json({ orders });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request, { stateChanging: true });
    const body = await readJsonBody(request);
    const input = parseOrThrow(placeOrderSchema, body);
    const order = await placeOrder(userId, input, new Date());
    return NextResponse.json(order, { status: 201 });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
