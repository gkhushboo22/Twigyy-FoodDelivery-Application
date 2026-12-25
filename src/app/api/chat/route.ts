import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  getConversationForUser,
  getLatestConversationForUser,
  listConversationsForUser,
} from "@/agent/memory";
import { runAgentTurn } from "@/agent/run";
import {
  DELETE as mcpDelete,
  GET as mcpGet,
  POST as mcpPost,
} from "@/app/mcp/route";
import { connectToDatabase } from "@/db/client";
import { getProfile } from "@/domain/auth";
import { AppError, toPublicError } from "@/domain/errors";
import { parseOrThrow } from "@/domain/validation";
import {
  errorResponse,
  getClientIp,
  readJsonBody,
  requireAuth,
} from "@/lib/http";

export const maxDuration = 60;

const chatRequestSchema = z.strictObject({
  message: z.string().trim().min(1, "Message is required.").max(1000),
  conversationId: z.string().trim().min(1).max(64).nullable().optional(),
});

function routeMcpFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const req = input instanceof Request ? input : new Request(input, init);
  const method = req.method.toUpperCase();
  if (method === "GET") return mcpGet(req);
  if (method === "POST") return mcpPost(req);
  if (method === "DELETE") return mcpDelete(req);
  return Promise.resolve(new Response(null, { status: 405 }));
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await connectToDatabase();
    const userId = await requireAuth(request);
    const conversationId = request.nextUrl.searchParams.get("conversationId");

    const conversation = conversationId
      ? await getConversationForUser(userId, conversationId)
      : await getLatestConversationForUser(userId);
    const conversations = await listConversationsForUser(userId);

    return NextResponse.json({
      conversation: conversation
        ? {
            id: conversation.id,
            messages: conversation.messages,
            pendingConfirmation: conversation.pendingConfirmation,
            excludeAllergens: conversation.excludeAllergens,
            maxTotal: conversation.maxTotal,
            lastOrderId: conversation.lastOrderId,
          }
        : null,
      conversations,
    });
  } catch (error: unknown) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  let userId: string;
  let message: string;
  let conversationId: string | null | undefined;
  let profile;

  try {
    await connectToDatabase();
    userId = await requireAuth(request, { stateChanging: true });
    const body = await readJsonBody(request);
    const input = parseOrThrow(chatRequestSchema, body);
    message = input.message;
    conversationId = input.conversationId ?? undefined;
    profile = await getProfile(userId);
    if (!profile.profileCompleted) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Please complete your profile (city, diet, allergens, budget, and delivery address) before ordering with Genie.",
      );
    }
  } catch (error: unknown) {
    return errorResponse(error);
  }

  const origin = new URL(request.url).origin;
  const mcpUrl = `${origin}/mcp`;
  const ip = getClientIp(request);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      };

      try {
        await runAgentTurn({
          userId,
          profile,
          conversationId,
          userMessage: message,
          mcpUrl,
          ip,
          now: new Date(),
          stream: true,
          fetchFn: routeMcpFetch,
          onEvent: (event) => {
            send(event as unknown as Record<string, unknown>);
          },
        });
      } catch (error: unknown) {
        const mapped = toPublicError(error);
        send({
          type: "error",
          code: mapped.body.error.code,
          message: mapped.body.error.message,
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
