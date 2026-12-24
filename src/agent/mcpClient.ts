import { createMCPClient } from "@ai-sdk/mcp";
import { createTokenForUser, revokeUserToken } from "@/domain/auth";

export interface EphemeralMcpContext {
  callTool: (name: string, args: Record<string, unknown>) => Promise<{
    isError?: boolean;
    content: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
  }>;
  getTools: () => Promise<Record<string, unknown>>;
  close: () => Promise<void>;
}

/**
 * Issues a short-lived bearer token scoped strictly to `userId`, connects to `/mcp`
 * via the Vercel AI SDK MCP client, runs `fn`, and ALWAYS closes the client and
 * revokes the token in `finally` — never exposing the token to browsers or logs.
 */
export async function withEphemeralMcpClient<T>(params: {
  userId: string;
  mcpUrl: string;
  ip: string;
  now: Date;
  fetchFn?: typeof fetch;
  fn: (client: EphemeralMcpContext) => Promise<T>;
}): Promise<T> {
  const { token, info } = await createTokenForUser(
    params.userId,
    { label: "genie-ephemeral" },
    params.ip,
    params.now,
  );

  let mcpClient: Awaited<ReturnType<typeof createMCPClient>> | null = null;
  try {
    mcpClient = await createMCPClient({
      clientName: "twiggy-genie-agent",
      transport: {
        type: "http",
        url: params.mcpUrl,
        headers: {
          Authorization: `Bearer ${token}`,
        },
        ...(params.fetchFn ? { fetch: params.fetchFn } : {}),
      },
    });

    const activeClient = mcpClient;
    return await params.fn({
      callTool: async (name, args) => {
        const result = await activeClient.callTool({
          name,
          arguments: args,
        });
        return result as {
          isError?: boolean;
          content: Array<{ type: string; text?: string }>;
          structuredContent?: Record<string, unknown>;
        };
      },
      getTools: async () => {
        const toolSet = await activeClient.tools();
        return toolSet as unknown as Record<string, unknown>;
      },
      close: async () => {
        await activeClient.close();
      },
    });
  } finally {
    if (mcpClient) {
      await mcpClient.close().catch(() => {});
    }
    // Always revoke the ephemeral token even on LLM 429, error, or disconnect.
    await revokeUserToken(params.userId, info.id, new Date()).catch(() => {});
  }
}
