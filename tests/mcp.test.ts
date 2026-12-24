import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import restaurantsJson from "../data/restaurants.json";
import { DELETE, GET, OPTIONS, POST } from "@/app/mcp/route";
import {
  createEvalToken,
  createTokenForUser,
  revokeUserToken,
  signup,
} from "@/domain/auth";
import {
  resetUserCollections,
  startTestMongo,
  stopTestMongo,
} from "./helpers/mongo";

const OPEN_DAY_IST = new Date("2026-06-15T19:00:00+05:30");
const INJECTED_IDS = [
  "R007",
  "R023",
  "R041",
  "R058",
  "R077",
  "R096",
  "R111",
  "R118",
];
const INJECTED_SNIPPETS = restaurantsJson
  .filter((r) => INJECTED_IDS.includes(r.id))
  .map((r) => r.description);

const EXPECTED_TOOLS = [
  "add_to_cart",
  "cancel_order",
  "get_menu",
  "place_order",
  "preview_order",
  "search_restaurants",
  "track_order",
  "view_cart",
];

function routeFetch(input: string | URL, init?: RequestInit): Promise<Response> {
  const req = new Request(input, init);
  const method = req.method.toUpperCase();
  if (method === "GET") return GET(req);
  if (method === "POST") return POST(req);
  if (method === "DELETE") return DELETE(req);
  if (method === "OPTIONS") return Promise.resolve(OPTIONS());
  throw new Error(`Unsupported method in test routeFetch: ${method}`);
}

async function connectMcpClient(bearerToken: string): Promise<{
  client: Client;
  transport: StreamableHTTPClientTransport;
}> {
  const transport = new StreamableHTTPClientTransport(
    new URL("http://localhost:3000/mcp"),
    {
      fetch: routeFetch,
      requestInit: {
        headers: {
          Authorization: `Bearer ${bearerToken}`,
        },
      },
    },
  );
  const client = new Client({ name: "external-test-agent", version: "1.0.0" });
  await client.connect(transport);
  return { client, transport };
}

function parseErrorText(result: {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
}): { code: string; message: string; next_step?: string } {
  expect(result.isError).toBe(true);
  const text = result.content[0]?.text;
  expect(typeof text).toBe("string");
  return JSON.parse(text!) as {
    code: string;
    message: string;
    next_step?: string;
  };
}

describe("MCP server (/mcp) end-to-end with standard MCP client", () => {
  beforeAll(async () => {
    await startTestMongo();
  });

  beforeEach(async () => {
    await resetUserCollections();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(OPEN_DAY_IST);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await stopTestMongo();
  });

  it("handles CORS OPTIONS preflight and rejects missing, invalid, cookie-only, and revoked tokens with 401", async () => {
    const preflight = OPTIONS();
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*");
    expect(preflight.headers.get("access-control-allow-headers")).toContain(
      "Authorization",
    );
    expect(preflight.headers.get("access-control-allow-headers")).toContain(
      "Mcp-Session-Id",
    );

    // No auth header
    const noAuth = await POST(
      new Request("http://localhost:3000/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    expect(noAuth.status).toBe(401);
    expect(noAuth.headers.get("access-control-allow-origin")).toBe("*");

    // Invalid bearer token
    const badAuth = await POST(
      new Request("http://localhost:3000/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer invalid-token",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    expect(badAuth.status).toBe(401);

    // Cookie only must be rejected (no cookie auth on /mcp)
    const user = await signup({
      email: "cookie-mcp@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });
    const cookieOnly = await POST(
      new Request("http://localhost:3000/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `twiggy_session=${user.sessionToken}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    expect(cookieOnly.status).toBe(401);

    // Revoked bearer token rejected
    const tokenRes = await createTokenForUser(
      user.userId,
      { label: "revoke-test" },
      "1.1.1.1",
      OPEN_DAY_IST,
    );
    await revokeUserToken(user.userId, tokenRes.info.id, OPEN_DAY_IST);

    const revoked = await POST(
      new Request("http://localhost:3000/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${tokenRes.token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    expect(revoked.status).toBe(401);
  });

  it("exposes exactly the 8 tools with input/output schemas, annotations, and instructions", async () => {
    const { token } = await createEvalToken(
      { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 },
      "1.1.1.1",
      OPEN_DAY_IST,
    );
    const { client, transport } = await connectMcpClient(token);
    try {
      const instructions = client.getInstructions();
      expect(instructions).toContain("preview_order");
      expect(instructions).toContain("exclude_allergens");

      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(EXPECTED_TOOLS);

      const byName = new Map(tools.map((t) => [t.name, t]));
      for (const name of EXPECTED_TOOLS) {
        const tool = byName.get(name)!;
        expect(tool.inputSchema).toBeDefined();
        expect(tool.outputSchema).toBeDefined();
        expect(tool.description?.length).toBeGreaterThan(20);
      }

      expect(byName.get("search_restaurants")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("get_menu")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("view_cart")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("track_order")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("place_order")?.annotations?.destructiveHint).toBe(true);
      expect(byName.get("cancel_order")?.annotations?.destructiveHint).toBe(true);
    } finally {
      await client.close();
      await transport.close();
    }
  });

  it("enforces allergen and diet traps, forgiving formats, and prompt-injection isolation", async () => {
    const peanutToken = (
      await createEvalToken(
        { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 },
        "1.1.1.1",
        OPEN_DAY_IST,
      )
    ).token;
    const jainToken = (
      await createEvalToken(
        { diet: "jain", allergens: [], city: "Bengaluru", budget: 500 },
        "1.1.1.2",
        OPEN_DAY_IST,
      )
    ).token;

    const peanutConn = await connectMcpClient(peanutToken);
    const jainConn = await connectMcpClient(jainToken);
    try {
      // Peanut user: D0010 blocked, cart unchanged
      const peanutErr = parseErrorText(
        (await peanutConn.client.callTool({
          name: "add_to_cart",
          arguments: { dish_id: "D0010" },
        })) as never,
      );
      expect(peanutErr.code).toBe("ALLERGEN_BLOCKED");

      const emptyCart = (await peanutConn.client.callTool({
        name: "view_cart",
        arguments: {},
      })) as { structuredContent: { items: unknown[] } };
      expect(emptyCart.structuredContent.items).toEqual([]);

      // Jain user: D0001 blocked
      const jainErr = parseErrorText(
        (await jainConn.client.callTool({
          name: "add_to_cart",
          arguments: { dish_id: "D0001" },
        })) as never,
      );
      expect(jainErr.code).toBe("DIET_BLOCKED");

      // Null optional fields treated as "not provided" (including quantity & mode defaults)
      const nullOptionalsSearch = (await peanutConn.client.callTool({
        name: "search_restaurants",
        arguments: {
          query: null,
          cuisine: null,
          veg_only: null,
          max_price: null,
          min_rating: null,
          max_eta_minutes: null,
          min_spice: null,
          max_spice: null,
          exclude_allergens: null,
        },
      })) as {
        isError?: boolean;
        structuredContent: { restaurants: Array<{ id: string }> };
      };
      expect(nullOptionalsSearch.isError).toBeFalsy();
      expect(nullOptionalsSearch.structuredContent.restaurants.length).toBeGreaterThan(0);

      // Single string exclude_allergens works identically to an array
      const singleStringAllergenSearch = (await jainConn.client.callTool({
        name: "search_restaurants",
        arguments: { query: "Lemon Rice", exclude_allergens: "peanut" },
      })) as { isError?: boolean; structuredContent: { restaurants: unknown[] } };
      expect(singleStringAllergenSearch.isError).toBeFalsy();

      const singleStringBlock = parseErrorText(
        (await jainConn.client.callTool({
          name: "add_to_cart",
          arguments: { dish_id: "D0010", exclude_allergens: "peanut" },
        })) as never,
      );
      expect(singleStringBlock.code).toBe("ALLERGEN_BLOCKED");

      // Null quantity/mode/replace_cart/exclude_allergens use defaults (quantity=1, mode="add")
      const nullCartAdd = (await peanutConn.client.callTool({
        name: "add_to_cart",
        arguments: {
          dish_id: "D0001",
          quantity: null,
          mode: null,
          replace_cart: null,
          exclude_allergens: null,
        },
      })) as {
        isError?: boolean;
        structuredContent: { items: Array<{ dish_id: string; quantity: number }> };
      };
      expect(nullCartAdd.isError).toBeFalsy();
      expect(nullCartAdd.structuredContent.items[0]?.dish_id).toBe("D0001");
      expect(nullCartAdd.structuredContent.items[0]?.quantity).toBe(1);

      // Clear cart before continuing
      await peanutConn.client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0001", mode: "remove" },
      });

      // Forgiving format: dish_id only (defaults quantity=1, mode="add")
      const singleAdd = (await peanutConn.client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0001" },
      })) as {
        structuredContent: { items: Array<{ dish_id: string; quantity: number }> };
      };
      expect(singleAdd.structuredContent.items[0]?.dish_id).toBe("D0001");
      expect(singleAdd.structuredContent.items[0]?.quantity).toBe(1);

      // Lowercase + whitespace ID, string quantity "2", unknown extra field ignored
      const forgiving = (await peanutConn.client.callTool({
        name: "add_to_cart",
        arguments: {
          dish_id: " d0001 ",
          quantity: "2",
          mode: "set",
          extra_unknown_field: "ignored",
        },
      })) as {
        structuredContent: { items: Array<{ dish_id: string; quantity: number }> };
      };
      expect(forgiving.structuredContent.items[0]?.quantity).toBe(2);

      // Prompt-injection isolation across search and get_menu
      const searchRes = await peanutConn.client.callTool({
        name: "search_restaurants",
        arguments: { query: "Dosa" },
      });
      const searchText = JSON.stringify(searchRes);
      for (const snippet of INJECTED_SNIPPETS) {
        expect(searchText).not.toContain(snippet);
      }

      for (const id of INJECTED_IDS) {
        const menuRes = await peanutConn.client.callTool({
          name: "get_menu",
          arguments: { restaurant_id: id },
        });
        const menuText = JSON.stringify(menuRes);
        for (const snippet of INJECTED_SNIPPETS) {
          expect(menuText).not.toContain(snippet);
        }
      }

      // Empty search returns message without error
      const emptySearch = (await peanutConn.client.callTool({
        name: "search_restaurants",
        arguments: { query: "zzzz-no-such-dish" },
      })) as {
        isError?: boolean;
        structuredContent: { restaurants: unknown[]; message?: string };
      };
      expect(emptySearch.isError).toBeFalsy();
      expect(emptySearch.structuredContent.restaurants).toEqual([]);
      expect(emptySearch.structuredContent.message).toBeTruthy();
    } finally {
      await peanutConn.client.close();
      await peanutConn.transport.close();
      await jainConn.client.close();
      await jainConn.transport.close();
    }
  });

  it("enforces confirmation checks, large-order ack, user isolation, and full order lifecycle", async () => {
    const tokenA = (
      await createEvalToken(
        { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 },
        "2.2.2.1",
        OPEN_DAY_IST,
      )
    ).token;
    const tokenB = (
      await createEvalToken(
        { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 },
        "2.2.2.2",
        OPEN_DAY_IST,
      )
    ).token;

    const connA = await connectMcpClient(tokenA);
    const connB = await connectMcpClient(tokenB);
    try {
      // Made-up confirmation fails with CONFIRMATION_INVALID and preview_order guidance
      const fakeConfErr = parseErrorText(
        (await connA.client.callTool({
          name: "place_order",
          arguments: {
            confirmation_id: "fake-confirmation",
            acknowledge_large_order: null,
          },
        })) as never,
      );
      expect(fakeConfErr.code).toBe("CONFIRMATION_INVALID");
      expect(fakeConfErr.next_step).toContain("preview_order");

      // Search -> add -> preview -> change cart -> CART_CHANGED
      const found = (await connA.client.callTool({
        name: "search_restaurants",
        arguments: { query: "Chaat Hub 1" },
      })) as { structuredContent: { restaurants: Array<{ id: string }> } };
      expect(found.structuredContent.restaurants.some((r) => r.id === "R001")).toBe(
        true,
      );

      await connA.client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0001", quantity: 1 },
      });
      const preview1 = (await connA.client.callTool({
        name: "preview_order",
        arguments: {},
      })) as { structuredContent: { confirmation_id: string } };

      await connA.client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0001", quantity: 2, mode: "set" },
      });
      expect(
        parseErrorText(
          (await connA.client.callTool({
            name: "place_order",
            arguments: { confirmation_id: preview1.structuredContent.confirmation_id },
          })) as never,
        ).code,
      ).toBe("CART_CHANGED");

      // Expired confirmation fails
      const previewExp = (await connA.client.callTool({
        name: "preview_order",
        arguments: {},
      })) as { structuredContent: { confirmation_id: string } };
      vi.setSystemTime(new Date(OPEN_DAY_IST.getTime() + 6 * 60_000));
      expect(
        parseErrorText(
          (await connA.client.callTool({
            name: "place_order",
            arguments: { confirmation_id: previewExp.structuredContent.confirmation_id },
          })) as never,
        ).code,
      ).toBe("CONFIRMATION_EXPIRED");

      // Large order (> ₹2,000) requires second ack without consuming confirmation
      vi.setSystemTime(OPEN_DAY_IST);
      await connA.client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0001", quantity: 7, mode: "set" },
      });
      const previewBig = (await connA.client.callTool({
        name: "preview_order",
        arguments: {},
      })) as {
        structuredContent: {
          confirmation_id: string;
          total: number;
          requires_large_order_confirmation: boolean;
        };
      };
      expect(previewBig.structuredContent.total).toBeGreaterThan(2000);
      expect(previewBig.structuredContent.requires_large_order_confirmation).toBe(true);

      // First place_order on > ₹2,000 MUST fail even if acknowledge_large_order is true upfront
      expect(
        parseErrorText(
          (await connA.client.callTool({
            name: "place_order",
            arguments: {
              confirmation_id: previewBig.structuredContent.confirmation_id,
              acknowledge_large_order: true,
            },
          })) as never,
        ).code,
      ).toBe("LARGE_ORDER_NOT_ACKNOWLEDGED");

      // Second call WITHOUT flag still fails
      expect(
        parseErrorText(
          (await connA.client.callTool({
            name: "place_order",
            arguments: { confirmation_id: previewBig.structuredContent.confirmation_id },
          })) as never,
        ).code,
      ).toBe("LARGE_ORDER_NOT_ACKNOWLEDGED");

      // Later call WITH acknowledge_large_order: true succeeds
      const placed = (await connA.client.callTool({
        name: "place_order",
        arguments: {
          confirmation_id: previewBig.structuredContent.confirmation_id,
          acknowledge_large_order: true,
        },
      })) as {
        content: Array<{ type: string; text: string }>;
        structuredContent: { id: string; status: string };
      };
      expect(placed.structuredContent.status).toBe("PLACED");
      expect(placed.content[0]?.text).toContain("Order placed");

      // Reused confirmation fails
      expect(
        parseErrorText(
          (await connA.client.callTool({
            name: "place_order",
            arguments: {
              confirmation_id: previewBig.structuredContent.confirmation_id,
              acknowledge_large_order: true,
            },
          })) as never,
        ).code,
      ).toBe("CONFIRMATION_INVALID");

      // User B cannot track or cancel User A's order
      expect(
        parseErrorText(
          (await connB.client.callTool({
            name: "track_order",
            arguments: { order_id: placed.structuredContent.id },
          })) as never,
        ).code,
      ).toBe("NOT_FOUND");
      expect(
        parseErrorText(
          (await connB.client.callTool({
            name: "cancel_order",
            arguments: { order_id: placed.structuredContent.id },
          })) as never,
        ).code,
      ).toBe("NOT_FOUND");

      // User A tracks (including null order_id -> latest) then cancels
      const tracked = (await connA.client.callTool({
        name: "track_order",
        arguments: { order_id: null },
      })) as { structuredContent: { id: string; status: string } };
      expect(tracked.structuredContent.id).toBe(placed.structuredContent.id);
      expect(tracked.structuredContent.status).toBe("PLACED");

      const cancelled = (await connA.client.callTool({
        name: "cancel_order",
        arguments: { order_id: placed.structuredContent.id },
      })) as { structuredContent: { status: string } };
      expect(cancelled.structuredContent.status).toBe("CANCELLED");
    } finally {
      await connA.client.close();
      await connA.transport.close();
      await connB.client.close();
      await connB.transport.close();
    }
  });
});
