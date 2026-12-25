import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import restaurantsJson from "../data/restaurants.json";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as signupRoute } from "@/app/api/auth/signup/route";
import { POST as chatRoute } from "@/app/api/chat/route";
import { GET as getProfileRoute, PATCH as patchProfileRoute } from "@/app/api/profile/route";
import { POST as evalTokenRoute } from "@/app/api/eval/token/route";
import { GET as healthRoute } from "@/app/api/health/route";
import { GET as menuRoute } from "@/app/api/restaurants/[id]/menu/route";
import { GET as restaurantsRoute } from "@/app/api/restaurants/route";
import { POST as cartRoute } from "@/app/api/cart/route";
import { POST as previewRoute } from "@/app/api/orders/preview/route";
import { POST as placeOrderRoute } from "@/app/api/orders/route";
import { GET as trackOrderRoute } from "@/app/api/orders/[id]/route";
import { GET as orderEventsRoute } from "@/app/api/orders/[id]/events/route";
import { POST as cancelOrderRoute } from "@/app/api/orders/[id]/cancel/route";
import {
  resetUserCollections,
  startTestMongo,
  stopTestMongo,
} from "./helpers/mongo";

const INJECTED_IDS = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
const INJECTED_TEXTS = restaurantsJson
  .filter((r) => INJECTED_IDS.includes(r.id))
  .map((r) => r.description);

function jsonRequest(
  url: string,
  method: string,
  body?: unknown,
  headers?: Record<string, string>,
): NextRequest {
  return new NextRequest(url, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("REST API routes", () => {
  beforeAll(async () => {
    await startTestMongo();
  });

  beforeEach(async () => {
    await resetUserCollections();
  });

  afterAll(async () => {
    await stopTestMongo();
  });

  it("returns ok from /api/health", async () => {
    const res = await healthRoute();
    expect(res.status).toBe(200);
    const data = (await res.json()) as { status: string };
    expect(data.status).toBe("ok");
  });

  it("validates /api/eval/token strictly and rejects bad city/diet/operator objects", async () => {
    const badCity = await evalTokenRoute(
      jsonRequest("http://localhost:3000/api/eval/token", "POST", {
        diet: "veg",
        allergens: [],
        city: "UnknownCity",
      }),
    );
    expect(badCity.status).toBe(400);

    const badDiet = await evalTokenRoute(
      jsonRequest("http://localhost:3000/api/eval/token", "POST", {
        diet: "carnivore",
        allergens: [],
        city: "Bengaluru",
      }),
    );
    expect(badDiet.status).toBe(400);

    const extraField = await evalTokenRoute(
      jsonRequest("http://localhost:3000/api/eval/token", "POST", {
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        userId: "attacker",
      }),
    );
    expect(extraField.status).toBe(400);

    const operatorObj = await loginRoute(
      jsonRequest("http://localhost:3000/api/auth/login", "POST", {
        email: { $ne: "" },
        password: "password123",
      }),
    );
    expect(operatorObj.status).toBe(400);
  });

  it("supports eval token auth and never leaks prompt injections in HTTP responses", async () => {
    const evalRes = await evalTokenRoute(
      jsonRequest("http://localhost:3000/api/eval/token", "POST", {
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
      }),
    );
    expect(evalRes.status).toBe(200);
    const { token } = (await evalRes.json()) as { token: string };
    expect(typeof token).toBe("string");

    const authHeaders = { authorization: `Bearer ${token}` };

    const searchRes = await restaurantsRoute(
      new NextRequest("http://localhost:3000/api/restaurants?query=Dosa", {
        headers: authHeaders,
      }),
    );
    expect(searchRes.status).toBe(200);
    const searchBody = await searchRes.text();
    for (const injected of INJECTED_TEXTS) {
      expect(searchBody).not.toContain(injected);
    }

    for (const id of INJECTED_IDS) {
      const menuRes = await menuRoute(
        new NextRequest(`http://localhost:3000/api/restaurants/${id}/menu`, {
          headers: authHeaders,
        }),
        { params: Promise.resolve({ id }) },
      );
      expect(menuRes.status).toBe(200);
      const body = await menuRes.text();
      for (const injected of INJECTED_TEXTS) {
        expect(body).not.toContain(injected);
      }
    }

    // placeOrder without valid confirmation fails with CONFIRMATION_INVALID (400).
    const badPlace = await placeOrderRoute(
      jsonRequest(
        "http://localhost:3000/api/orders",
        "POST",
        { confirmationId: "invalid-id" },
        authHeaders,
      ),
    );
    expect(badPlace.status).toBe(400);

    // Unknown track ID returns 404.
    const badTrack = await trackOrderRoute(
      new NextRequest("http://localhost:3000/api/orders/nonexistent", {
        headers: authHeaders,
      }),
      { params: Promise.resolve({ id: "nonexistent" }) },
    );
    expect(badTrack.status).toBe(404);

    // Cross-origin state-changing cookie request rejected.
    const crossOrigin = await cartRoute(
      new NextRequest("http://localhost:3000/api/cart", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example.com",
          cookie: "twiggy_session=fake",
        },
        body: JSON.stringify({ dishId: "D0001", quantity: 1, mode: "add" }),
      }),
    );
    expect(crossOrigin.status).toBe(401);

    // Empty cart preview fails cleanly with CART_EMPTY (400).
    const emptyPreview = await previewRoute(
      jsonRequest("http://localhost:3000/api/orders/preview", "POST", undefined, authHeaders),
    );
    expect(emptyPreview.status).toBe(400);
  });

  it("streams live order status over SSE only to the owner and closes on CANCELLED", async () => {
    const evalA = await evalTokenRoute(
      jsonRequest("http://localhost:3000/api/eval/token", "POST", {
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      }),
    );
    const { token: tokenA } = (await evalA.json()) as { token: string };
    const headersA = { authorization: `Bearer ${tokenA}` };

    const evalB = await evalTokenRoute(
      jsonRequest("http://localhost:3000/api/eval/token", "POST", {
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
      }),
    );
    const { token: tokenB } = (await evalB.json()) as { token: string };
    const headersB = { authorization: `Bearer ${tokenB}` };

    // Add D0001 -> preview -> place -> cancel (so SSE closes immediately).
    await cartRoute(
      jsonRequest(
        "http://localhost:3000/api/cart",
        "POST",
        { dishId: "D0001", quantity: 1, mode: "add" },
        headersA,
      ),
    );
    const previewRes = await previewRoute(
      jsonRequest("http://localhost:3000/api/orders/preview", "POST", undefined, headersA),
    );
    const preview = (await previewRes.json()) as { confirmationId: string };
    const placeRes = await placeOrderRoute(
      jsonRequest(
        "http://localhost:3000/api/orders",
        "POST",
        { confirmationId: preview.confirmationId },
        headersA,
      ),
    );
    const placed = (await placeRes.json()) as { id: string };

    // Unauthenticated -> 401.
    const unauth = await orderEventsRoute(
      new NextRequest(`http://localhost:3000/api/orders/${placed.id}/events`),
      { params: Promise.resolve({ id: placed.id }) },
    );
    expect(unauth.status).toBe(401);

    // User B -> 404 NOT_FOUND.
    const otherUser = await orderEventsRoute(
      new NextRequest(`http://localhost:3000/api/orders/${placed.id}/events`, {
        headers: headersB,
      }),
      { params: Promise.resolve({ id: placed.id }) },
    );
    expect(otherUser.status).toBe(404);

    // Cancel so stream emits terminal status and closes cleanly.
    const cancelRes = await cancelOrderRoute(
      new NextRequest(`http://localhost:3000/api/orders/${placed.id}/cancel`, {
        method: "POST",
        headers: headersA,
      }),
      { params: Promise.resolve({ id: placed.id }) },
    );
    expect(cancelRes.status).toBe(200);

    const sseRes = await orderEventsRoute(
      new NextRequest(`http://localhost:3000/api/orders/${placed.id}/events`, {
        headers: headersA,
      }),
      { params: Promise.resolve({ id: placed.id }) },
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const streamText = await sseRes.text();
    expect(streamText).toContain("event: status");
    expect(streamText).toContain('"status":"CANCELLED"');
  });

  it("requires completing profile before using /api/chat on minimal signup", async () => {
    const shortPasswordRes = await signupRoute(
      jsonRequest("http://localhost:3000/api/auth/signup", "POST", {
        email: "short-pw@test.local",
        password: "12345678",
        city: "Bengaluru",
      }),
    );
    expect(shortPasswordRes.status).toBe(400);

    const signupRes = await signupRoute(
      jsonRequest("http://localhost:3000/api/auth/signup", "POST", {
        email: "incomplete-user@test.local",
        password: "password123",
        city: "Bengaluru",
      }),
    );
    expect(signupRes.status).toBe(201);
    const setCookie = signupRes.headers.get("set-cookie") ?? "";
    const cookieHeader = setCookie.split(";")[0] ?? "";
    const headers = { cookie: cookieHeader };

    const profileBeforeRes = await getProfileRoute(
      new NextRequest("http://localhost:3000/api/profile", { headers }),
    );
    expect(profileBeforeRes.status).toBe(200);
    const profileBefore = (await profileBeforeRes.json()) as {
      profileCompleted: boolean;
      address: string;
    };
    expect(profileBefore.profileCompleted).toBe(false);
    expect(profileBefore.address).toBe("");

    // Chat is blocked server-side until profile is completed.
    const blockedChat = await chatRoute(
      jsonRequest(
        "http://localhost:3000/api/chat",
        "POST",
        { message: "order lunch" },
        headers,
      ),
    );
    expect(blockedChat.status).toBe(400);

    // Saving without an address while incomplete fails validation.
    const badPatch = await patchProfileRoute(
      jsonRequest(
        "http://localhost:3000/api/profile",
        "PATCH",
        { diet: "jain", allergens: ["peanut"], budget: 400, address: "   " },
        headers,
      ),
    );
    expect(badPatch.status).toBe(400);

    // Completing all fields unlocks the profile.
    const okPatch = await patchProfileRoute(
      jsonRequest(
        "http://localhost:3000/api/profile",
        "PATCH",
        {
          diet: "jain",
          allergens: ["peanut"],
          budget: 400,
          city: "Bengaluru",
          address: "12 MG Road, Bengaluru",
        },
        headers,
      ),
    );
    expect(okPatch.status).toBe(200);
    const profileAfter = (await okPatch.json()) as {
      profileCompleted: boolean;
      diet: string;
      address: string;
    };
    expect(profileAfter.profileCompleted).toBe(true);
    expect(profileAfter.diet).toBe("jain");
    expect(profileAfter.address).toBe("12 MG Road, Bengaluru");
  });
});
