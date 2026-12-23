import { NextResponse, type NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { addToCart, viewCart } from "@/domain/cart";
import { addToCartSchema, parseOrThrow } from "@/domain/validation";
import { errorResponse, readJsonBody, requireAuth } from "@/lib/http";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request);
    const cart = await viewCart(userId, new Date());
    return NextResponse.json(cart);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request, { stateChanging: true });
    const body = await readJsonBody(request);
    const input = parseOrThrow(addToCartSchema, body);
    const cart = await addToCart(userId, input, new Date());
    return NextResponse.json(cart);
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
