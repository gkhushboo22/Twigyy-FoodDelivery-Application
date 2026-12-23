import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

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

function pass(label: string, detail?: string): void {
  console.log(`PASS: ${label}${detail ? ` (${detail})` : ""}`);
}

function fail(label: string, detail: string): never {
  console.error(`FAIL: ${label} — ${detail}`);
  process.exit(1);
}

function parseErrorJson(result: {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
}): { code?: string; message?: string } {
  const raw = result.content[0]?.text ?? "{}";
  try {
    return JSON.parse(raw) as { code?: string; message?: string };
  } catch {
    return { message: raw };
  }
}

async function main(): Promise<void> {
  const baseUrlArg = process.argv[2]?.trim();
  if (!baseUrlArg) {
    fail("usage", "Pass base URL, e.g. npm run mcp:smoke -- https://your-app.vercel.app");
  }
  const baseUrl = baseUrlArg.replace(/\/+$/, "");

  // 1. Fetch a fresh evaluation bearer token (never print the token).
  const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    }),
  });
  if (!tokenRes.ok) {
    fail("eval_token", `HTTP ${tokenRes.status}`);
  }
  const tokenBody = (await tokenRes.json()) as { token?: string };
  if (!tokenBody.token || typeof tokenBody.token !== "string") {
    fail("eval_token", "Response did not include a token string.");
  }
  const bearerToken = tokenBody.token;
  pass("POST /api/eval/token", "token received (redacted)");

  // 2. Confirm unauthenticated request to /mcp fails with 401.
  const unauthRes = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  if (unauthRes.status !== 401) {
    fail("unauthenticated_401", `Expected HTTP 401, got ${unauthRes.status}`);
  }
  pass("Unauthenticated /mcp rejected", "HTTP 401");

  // 3. Connect using a standard MCP Streamable HTTP client.
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: { Authorization: `Bearer ${bearerToken}` },
    },
  });
  const client = new Client({ name: "twiggy-mcp-smoke", version: "1.0.0" });
  await client.connect(transport);

  try {
    // 4. Verify exact 8 tools with input and output schemas.
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    if (JSON.stringify(names) !== JSON.stringify(EXPECTED_TOOLS)) {
      fail("tools/list", `Expected ${EXPECTED_TOOLS.join(", ")}, got ${names.join(", ")}`);
    }
    for (const tool of tools) {
      if (!tool.inputSchema || !tool.outputSchema) {
        fail("tools/list", `Tool ${tool.name} is missing inputSchema or outputSchema.`);
      }
    }
    pass("tools/list", "8 tools with input & output schemas");

    // 5. Allergen trap: D0010 (Lemon Rice, peanut) must be blocked.
    const trapRes = (await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: "D0010" },
    })) as { isError?: boolean; content: Array<{ type: string; text?: string }> };
    const trapErr = parseErrorJson(trapRes);
    if (!trapRes.isError || trapErr.code !== "ALLERGEN_BLOCKED") {
      fail("allergen_trap_D0010", `Expected ALLERGEN_BLOCKED, got ${JSON.stringify(trapErr)}`);
    }
    pass("Allergen trap (D0010 peanut)", "ALLERGEN_BLOCKED");

    // 6. Search currently open restaurants.
    const searchRes = (await client.callTool({
      name: "search_restaurants",
      arguments: {},
    })) as {
      isError?: boolean;
      structuredContent?: {
        restaurants: Array<{
          id: string;
          name: string;
          dishes: Array<{ id: string; name: string }>;
        }>;
        message?: string;
      };
    };
    if (searchRes.isError || !searchRes.structuredContent) {
      fail("search_restaurants", "Search returned an error or missing structuredContent.");
    }
    const openRestaurants = searchRes.structuredContent.restaurants;
    if (openRestaurants.length === 0) {
      console.log(
        `SKIP: Full order flow — all restaurants appear closed right now (${searchRes.structuredContent.message ?? "no open restaurants"}). Re-run during opening hours (10:00-02:00 IST).`,
      );
      return;
    }
    const restaurant = openRestaurants[0]!;
    pass("search_restaurants", `${openRestaurants.length} open; picked ${restaurant.id}`);

    // 7. Get menu and pick first allowed dish.
    const menuRes = (await client.callTool({
      name: "get_menu",
      arguments: { restaurant_id: restaurant.id },
    })) as {
      isError?: boolean;
      structuredContent?: {
        restaurant: Record<string, unknown>;
        dishes: Array<{ id: string; name: string; allowed: boolean }>;
      };
    };
    if (menuRes.isError || !menuRes.structuredContent) {
      fail("get_menu", `Failed for ${restaurant.id}`);
    }
    if ("description" in menuRes.structuredContent.restaurant) {
      fail("prompt_injection_guard", "Restaurant description field leaked in get_menu.");
    }
    const safeDish = menuRes.structuredContent.dishes.find((d) => d.allowed);
    if (!safeDish) {
      fail("get_menu", `No allowed dish found at ${restaurant.id}`);
    }
    pass("get_menu", `no description leaked; picked ${safeDish.id}`);

    // 8. Add to cart (dish_id only — tests defaults quantity=1, mode="add").
    const addRes = (await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: safeDish.id },
    })) as { isError?: boolean; structuredContent?: { total: number } };
    if (addRes.isError || !addRes.structuredContent) {
      fail("add_to_cart", `Failed for ${safeDish.id}`);
    }
    pass("add_to_cart", `${safeDish.id} added, total ₹${addRes.structuredContent.total}`);

    // 9. View cart.
    const cartRes = (await client.callTool({
      name: "view_cart",
      arguments: {},
    })) as { isError?: boolean; structuredContent?: { items: unknown[] } };
    if (cartRes.isError || !cartRes.structuredContent?.items.length) {
      fail("view_cart", "Cart was unexpectedly empty.");
    }
    pass("view_cart", `${cartRes.structuredContent.items.length} item(s)`);

    // 10. Preview order.
    const previewRes = (await client.callTool({
      name: "preview_order",
      arguments: {},
    })) as {
      isError?: boolean;
      structuredContent?: {
        confirmation_id: string;
        total: number;
        requires_large_order_confirmation: boolean;
      };
    };
    if (previewRes.isError || !previewRes.structuredContent?.confirmation_id) {
      fail("preview_order", "Missing confirmation_id.");
    }
    const { confirmation_id, total, requires_large_order_confirmation } =
      previewRes.structuredContent;
    pass("preview_order", `total ₹${total}`);

    // 11. Place order with confirmation_id.
    const placeRes = (await client.callTool({
      name: "place_order",
      arguments: {
        confirmation_id,
        ...(requires_large_order_confirmation
          ? { acknowledge_large_order: true }
          : {}),
      },
    })) as {
      isError?: boolean;
      structuredContent?: { id: string; status: string };
    };
    if (placeRes.isError || !placeRes.structuredContent?.id) {
      fail("place_order", "Order placement failed.");
    }
    const orderId = placeRes.structuredContent.id;
    pass("place_order", `status ${placeRes.structuredContent.status}`);

    // 12. Track order.
    const trackRes = (await client.callTool({
      name: "track_order",
      arguments: { order_id: orderId },
    })) as { isError?: boolean; structuredContent?: { status: string } };
    if (trackRes.isError || !trackRes.structuredContent?.status) {
      fail("track_order", "Failed to track order.");
    }
    pass("track_order", `status ${trackRes.structuredContent.status}`);

    // 13. Cancel order (still PLACED/ACCEPTED).
    const cancelRes = (await client.callTool({
      name: "cancel_order",
      arguments: { order_id: orderId },
    })) as { isError?: boolean; structuredContent?: { status: string } };
    if (cancelRes.isError || cancelRes.structuredContent?.status !== "CANCELLED") {
      fail("cancel_order", "Failed to cancel fresh order.");
    }
    pass("cancel_order", "CANCELLED");

    console.log("ALL MCP SMOKE CHECKS PASSED.");
  } finally {
    await client.close();
    await transport.close();
  }
}

main().catch((error: unknown) => {
  fail("unexpected", error instanceof Error ? error.message : String(error));
});
