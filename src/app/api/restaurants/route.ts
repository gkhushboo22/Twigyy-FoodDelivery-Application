import { NextResponse, type NextRequest } from "next/server";
import { connectToDatabase } from "@/db/client";
import { searchRestaurants } from "@/domain/search";
import { parseSearchQueryParams } from "@/domain/validation";
import { errorResponse, requireAuth } from "@/lib/http";

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request);
    const filters = parseSearchQueryParams(request.nextUrl.searchParams);
    const restaurants = await searchRestaurants(userId, filters, new Date());
    return NextResponse.json({ restaurants });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}
