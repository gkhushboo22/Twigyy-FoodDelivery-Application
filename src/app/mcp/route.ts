import { createMcpHandler } from "mcp-handler";
import { connectToDatabase } from "@/db/client";
import { getUserIdFromBearer } from "@/domain/auth";
import { toPublicError } from "@/domain/errors";
import {
  registerTwiggyTools,
  TWIGGY_MCP_INSTRUCTIONS,
  TWIGGY_MCP_SERVER_INFO,
} from "@/mcp/server";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID, Accept",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonError(error: unknown): Response {
  const mapped = toPublicError(error);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...CORS_HEADERS,
  };
  if (mapped.status === 401) {
    headers["WWW-Authenticate"] = 'Bearer realm="twiggy-mcp"';
  }
  return new Response(JSON.stringify(mapped.body), {
    status: mapped.status,
    headers,
  });
}

async function handleMcpRequest(request: Request): Promise<Response> {
  try {
    await connectToDatabase();
    // Bearer token only — never accept session cookies, and never log headers or tokens.
    const userId = await getUserIdFromBearer(
      request.headers.get("authorization"),
    );

    const handler = createMcpHandler(
      (server) => {
        registerTwiggyTools(server, {
          userId,
          getNow: () => new Date(),
        });
      },
      {
        serverInfo: TWIGGY_MCP_SERVER_INFO,
        instructions: TWIGGY_MCP_INSTRUCTIONS,
        verboseLogs: false,
      },
    );

    const response = await handler(request);
    return withCors(response);
  } catch (error: unknown) {
    return jsonError(error);
  }
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export const GET = handleMcpRequest;
export const POST = handleMcpRequest;
export const DELETE = handleMcpRequest;
