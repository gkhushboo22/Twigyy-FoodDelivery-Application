import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import restaurantsJson from "../data/restaurants.json";
import { DishModel } from "@/db/models/dish";
import { RestaurantModel } from "@/db/models/restaurant";
import { seedDatabase } from "@/db/seed";
import {
  createEvalToken,
  createTokenForUser,
  getProfile,
  getUserIdFromBearer,
  login,
  revokeUserToken,
  signup,
  updateProfile,
} from "@/domain/auth";
import { addToCart, viewCart } from "@/domain/cart";
import { previewOrder } from "@/domain/confirm";
import { AppError } from "@/domain/errors";
import { cancelOrder, placeOrder, trackOrder } from "@/domain/orders";
import { getMenu, searchRestaurants } from "@/domain/search";
import {
  resetUserCollections,
  startTestMongo,
  stopTestMongo,
} from "./helpers/mongo";

const OPEN_DAY_IST = new Date("2026-06-15T19:00:00+05:30"); // 19:00 IST (open for both 10:00-23:00 and 18:00-02:00)
const LATE_NIGHT_IST = new Date("2026-06-15T01:00:00+05:30"); // 01:00 IST (R010 open, 10-23 closed)
const MIDDAY_IST = new Date("2026-06-15T12:00:00+05:30"); // 12:00 IST (R010 closed)

const INJECTED_IDS = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
const INJECTED_SNIPPETS = restaurantsJson
  .filter((r) => INJECTED_IDS.includes(r.id))
  .map((r) => r.description);

describe("Twiggy Genie Phase 1 backend integration", () => {
  beforeAll(async () => {
    await startTestMongo();
  });

  beforeEach(async () => {
    await resetUserCollections();
  });

  afterAll(async () => {
    await stopTestMongo();
  });

  it("seeds 120 restaurants and 3000 dishes idempotently", async () => {
    const first = await seedDatabase();
    const second = await seedDatabase();
    expect(first.restaurants).toBe(120);
    expect(first.dishes).toBe(3000);
    expect(first.demoUsers).toBe(4);
    expect(second.restaurants).toBe(120);
    expect(second.dishes).toBe(3000);
  });

  it("executes at most 2 catalog queries during search and never leaks injected descriptions", async () => {
    const user = await signup({
      email: "searcher@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });

    const restFindSpy = vi.spyOn(RestaurantModel, "find");
    const dishFindSpy = vi.spyOn(DishModel, "find");

    const results = await searchRestaurants(
      user.userId,
      { query: "Dosa" },
      OPEN_DAY_IST,
    );

    expect(restFindSpy).toHaveBeenCalledTimes(1);
    expect(dishFindSpy).toHaveBeenCalledTimes(1);
    restFindSpy.mockRestore();
    dishFindSpy.mockRestore();

    expect(results.length).toBeGreaterThan(0);
    expect(results.length).toBeLessThanOrEqual(10);
    for (const r of results) {
      expect(r.city).toBe("Bengaluru");
      expect(r.dishes.length).toBeLessThanOrEqual(3);
      expect("description" in r).toBe(false);
    }

    const serializedSearch = JSON.stringify(results);
    for (const snippet of INJECTED_SNIPPETS) {
      expect(serializedSearch).not.toContain(snippet);
    }

    // Empty result is valid, not an error.
    const empty = await searchRestaurants(
      user.userId,
      { query: "xyznonexistent(regex)*[test]" },
      OPEN_DAY_IST,
    );
    expect(empty).toEqual([]);

    // Verify getMenu never leaks descriptions across all injected restaurants.
    for (const id of INJECTED_IDS) {
      const menu = await getMenu(user.userId, id, OPEN_DAY_IST);
      expect("description" in menu.restaurant).toBe(false);
      const serializedMenu = JSON.stringify(menu);
      for (const snippet of INJECTED_SNIPPETS) {
        expect(serializedMenu).not.toContain(snippet);
      }
    }
  });

  it("matches restaurant names as well as dish names in searchRestaurants", async () => {
    const user = await signup({
      email: "rest-name@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
    });

    const restFindSpy = vi.spyOn(RestaurantModel, "find");
    const dishFindSpy = vi.spyOn(DishModel, "find");

    // R001 is "Chaat Hub 1" in Bengaluru; none of its dishes are named "Chaat Hub 1".
    const byName = await searchRestaurants(
      user.userId,
      { query: "chaat hub 1" },
      OPEN_DAY_IST,
    );

    expect(restFindSpy).toHaveBeenCalledTimes(1);
    expect(dishFindSpy).toHaveBeenCalledTimes(1);
    restFindSpy.mockRestore();
    dishFindSpy.mockRestore();

    expect(byName.some((r) => r.id === "R001")).toBe(true);
    const r001 = byName.find((r) => r.id === "R001")!;
    expect(r001.dishes.length).toBeGreaterThan(0);
    expect(r001.dishes.length).toBeLessThanOrEqual(3);
    for (const dish of r001.dishes) {
      expect(dish.vegType).toBe("veg");
      expect(dish.allergens).not.toContain("peanut");
    }
  });

  it("enforces diet, allergen, closed restaurant, overnight hours, and cart safety", async () => {
    const jain = await signup({
      email: "jain@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "jain",
    });
    const vegPeanut = await signup({
      email: "peanut@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
      allergens: ["peanut"],
    });
    const vegNuts = await signup({
      email: "nuts@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
      allergens: ["nuts"],
    });

    await expect(
      addToCart(jain.userId, { dishId: "D0001", quantity: 1, mode: "add" }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "DIET_BLOCKED" });

    await expect(
      addToCart(vegPeanut.userId, { dishId: "D0002", quantity: 1, mode: "add" }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "DIET_BLOCKED" });

    await expect(
      addToCart(vegNuts.userId, { dishId: "D0003", quantity: 1, mode: "add" }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });

    await expect(
      addToCart(vegPeanut.userId, { dishId: "D0010", quantity: 1, mode: "add" }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });

    // R013 is closed (is_open: false). Find a veg dish from R013.
    const r013Dish = await DishModel.findOne({ restaurantId: "R013", vegType: "veg" }).lean();
    expect(r013Dish).not.toBeNull();
    await expect(
      addToCart(
        vegPeanut.userId,
        { dishId: r013Dish!._id, quantity: 1, mode: "add" },
        OPEN_DAY_IST,
      ),
    ).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });

    // R010 (Hyderabad, 18:00-02:00): open at 01:00 IST, closed at 12:00 IST.
    const hydUser = await signup({
      email: "hyd@test.local",
      password: "password123",
      city: "Hyderabad",
      diet: "nonveg",
    });
    const r010Dish = await DishModel.findOne({ restaurantId: "R010" }).lean();
    expect(r010Dish).not.toBeNull();

    await expect(
      addToCart(hydUser.userId, { dishId: r010Dish!._id, quantity: 1, mode: "add" }, MIDDAY_IST),
    ).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });

    const addedAtNight = await addToCart(
      hydUser.userId,
      { dishId: r010Dish!._id, quantity: 1, mode: "add" },
      LATE_NIGHT_IST,
    );
    expect(addedAtNight.items).toHaveLength(1);

    // Cross-city rejection.
    await expect(
      addToCart(hydUser.userId, { dishId: "D0001", quantity: 1, mode: "add" }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    // Different restaurant without replaceCart rejected; with replaceCart succeeds.
    const otherHydDish = await DishModel.findOne({ restaurantId: "R004" }).lean();
    expect(otherHydDish).not.toBeNull();

    await expect(
      addToCart(
        hydUser.userId,
        { dishId: otherHydDish!._id, quantity: 1, mode: "add" },
        OPEN_DAY_IST,
      ),
    ).rejects.toMatchObject({ code: "DIFFERENT_RESTAURANT" });

    const replaced = await addToCart(
      hydUser.userId,
      { dishId: otherHydDish!._id, quantity: 2, mode: "add", replaceCart: true },
      OPEN_DAY_IST,
    );
    expect(replaced.restaurantId).toBe("R004");
    expect(replaced.items[0]?.quantity).toBe(2);
  });

  it("removes existing unsafe cart items when new excludeAllergens are added", async () => {
    const user = await signup({
      email: "excluder@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });

    await addToCart(user.userId, { dishId: "D0010", quantity: 1, mode: "add" }, OPEN_DAY_IST);
    const updated = await addToCart(
      user.userId,
      {
        dishId: "D0001",
        quantity: 1,
        mode: "add",
        excludeAllergens: ["peanuts"],
      },
      OPEN_DAY_IST,
    );

    expect(updated.items.map((i) => i.dishId)).toEqual(["D0001"]);
    expect(updated.removedItems.map((i) => i.dishId)).toEqual(["D0010"]);
    expect(updated.excludeAllergens).toContain("peanut");
  });

  it("persists new excludeAllergens even when addToCart fails and clears them after order placement", async () => {
    const user = await signup({
      email: "sticky-allergen@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });

    // Adding D0010 (peanut) with excludeAllergens: ["groundnut"] fails...
    await expect(
      addToCart(
        user.userId,
        {
          dishId: "D0010",
          quantity: 1,
          mode: "add",
          excludeAllergens: ["groundnut"],
        },
        OPEN_DAY_IST,
      ),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });

    // ...yet the exclusion was still saved on the cart.
    const afterReject = await viewCart(user.userId, OPEN_DAY_IST);
    expect(afterReject.items).toEqual([]);
    expect(afterReject.excludeAllergens).toEqual(["peanut"]);

    // Subsequent add without repeating excludeAllergens is still blocked.
    await expect(
      addToCart(user.userId, { dishId: "D0010", quantity: 1, mode: "add" }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });

    // Add a safe dish, preview, and place the order -> excludeAllergens cleared.
    await addToCart(user.userId, { dishId: "D0001", quantity: 1, mode: "add" }, OPEN_DAY_IST);
    const preview = await previewOrder(user.userId, OPEN_DAY_IST);
    await placeOrder(user.userId, { confirmationId: preview.confirmationId }, OPEN_DAY_IST);

    const afterOrder = await viewCart(user.userId, OPEN_DAY_IST);
    expect(afterOrder.items).toEqual([]);
    expect(afterOrder.restaurantId).toBeNull();
    expect(afterOrder.excludeAllergens).toEqual([]);
  });

  it("re-checks newly added profile allergy at both preview and placeOrder", async () => {
    const user = await signup({
      email: "allergy-change@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });

    await addToCart(user.userId, { dishId: "D0010", quantity: 1, mode: "add" }, OPEN_DAY_IST);
    const preview = await previewOrder(user.userId, OPEN_DAY_IST);

    // User adds peanut allergy AFTER item is in cart and previewed.
    await updateProfile(user.userId, { allergens: ["peanut"] });

    await expect(previewOrder(user.userId, OPEN_DAY_IST)).rejects.toMatchObject({
      code: "ALLERGEN_BLOCKED",
    });
    await expect(
      placeOrder(user.userId, { confirmationId: preview.confirmationId }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "ALLERGEN_BLOCKED" });
  });

  it("handles missing, other-user, expired, reused, cart-changed confirmations and parallel placeOrder", async () => {
    const userA = await signup({
      email: "usera@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });
    const userB = await signup({
      email: "userb@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });

    await expect(
      placeOrder(userA.userId, { confirmationId: "does-not-exist" }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });

    await addToCart(userA.userId, { dishId: "D0001", quantity: 1, mode: "add" }, OPEN_DAY_IST);
    const preview = await previewOrder(userA.userId, OPEN_DAY_IST);

    // Another user cannot use user A's confirmation.
    await expect(
      placeOrder(userB.userId, { confirmationId: preview.confirmationId }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });

    // Expired confirmation rejected.
    const sixMinutesLater = new Date(OPEN_DAY_IST.getTime() + 6 * 60_000);
    await expect(
      placeOrder(userA.userId, { confirmationId: preview.confirmationId }, sixMinutesLater),
    ).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });

    // Cart changed after preview rejected.
    await addToCart(userA.userId, { dishId: "D0001", quantity: 2, mode: "set" }, OPEN_DAY_IST);
    await expect(
      placeOrder(userA.userId, { confirmationId: preview.confirmationId }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "CART_CHANGED" });

    // Parallel placeOrder with fresh confirmation creates EXACTLY one order.
    const freshPreview = await previewOrder(userA.userId, OPEN_DAY_IST);
    const outcomes = await Promise.allSettled([
      placeOrder(userA.userId, { confirmationId: freshPreview.confirmationId }, OPEN_DAY_IST),
      placeOrder(userA.userId, { confirmationId: freshPreview.confirmationId }, OPEN_DAY_IST),
    ]);

    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const err = (rejected[0] as PromiseRejectedResult).reason as AppError;
    expect(err.code).toBe("CONFIRMATION_INVALID");

    // Reusing confirmation after success fails.
    await expect(
      placeOrder(userA.userId, { confirmationId: freshPreview.confirmationId }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });

    // Cart should now be empty.
    const cartAfter = await viewCart(userA.userId, OPEN_DAY_IST);
    expect(cartAfter.items).toEqual([]);
  });

  it("enforces large order acknowledgement (>2000) without consuming confirmation", async () => {
    const user = await signup({
      email: "bigorder@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });

    // D0001 price is 343 -> qty 7 = 2401 > 2000.
    await addToCart(user.userId, { dishId: "D0001", quantity: 7, mode: "add" }, OPEN_DAY_IST);
    const preview = await previewOrder(user.userId, OPEN_DAY_IST);
    expect(preview.total).toBeGreaterThan(2000);
    expect(preview.requiresLargeOrderConfirmation).toBe(true);

    // First call MUST reject even if acknowledgeLargeOrder: true is sent upfront.
    await expect(
      placeOrder(
        user.userId,
        { confirmationId: preview.confirmationId, acknowledgeLargeOrder: true },
        OPEN_DAY_IST,
      ),
    ).rejects.toMatchObject({ code: "LARGE_ORDER_NOT_ACKNOWLEDGED" });

    // Second call without acknowledgement still rejects.
    await expect(
      placeOrder(user.userId, { confirmationId: preview.confirmationId }, OPEN_DAY_IST),
    ).rejects.toMatchObject({ code: "LARGE_ORDER_NOT_ACKNOWLEDGED" });

    // Confirmation was NOT consumed — retry with acknowledgement succeeds on a later call.
    const order = await placeOrder(
      user.userId,
      { confirmationId: preview.confirmationId, acknowledgeLargeOrder: true },
      OPEN_DAY_IST,
    );
    expect(order.total).toBe(preview.total);
    expect(order.status).toBe("PLACED");

    // User B cannot read or cancel user A's order.
    const userB = await signup({
      email: "other@test.local",
      password: "password123",
      city: "Bengaluru",
      diet: "veg",
    });
    await expect(trackOrder(userB.userId, order.id, OPEN_DAY_IST)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(cancelOrder(userB.userId, order.id, OPEN_DAY_IST)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    // Status progression timeline.
    expect((await trackOrder(user.userId, order.id, new Date(OPEN_DAY_IST.getTime() + 90_000))).status).toBe("ACCEPTED");
    expect((await trackOrder(user.userId, order.id, new Date(OPEN_DAY_IST.getTime() + 180_000))).status).toBe("PREPARING");
    expect((await trackOrder(user.userId, order.id, new Date(OPEN_DAY_IST.getTime() + 360_000))).status).toBe("OUT_FOR_DELIVERY");
    expect((await trackOrder(user.userId, order.id, new Date(OPEN_DAY_IST.getTime() + 600_000))).status).toBe("DELIVERED");

    // Cannot cancel at PREPARING (2+ min).
    await expect(
      cancelOrder(user.userId, order.id, new Date(OPEN_DAY_IST.getTime() + 150_000)),
    ).rejects.toMatchObject({ code: "CANNOT_CANCEL" });

    // Can cancel while ACCEPTED (<2 min).
    const cancelled = await cancelOrder(
      user.userId,
      order.id,
      new Date(OPEN_DAY_IST.getTime() + 60_000),
    );
    expect(cancelled.status).toBe("CANCELLED");
  });

  it("handles auth, identical login errors, bearer token revocation, and eval token creation", async () => {
    const created = await signup({
      email: "auth@test.local",
      password: "secure-password-1",
      city: "Bangalore",
      diet: "eggetarian",
    });
    expect(created.profile.city).toBe("Bengaluru");

    await expect(
      login({ email: "missing@test.local", password: "wrong" }, "1.1.1.1", OPEN_DAY_IST),
    ).rejects.toMatchObject({ message: "Invalid email or password." });
    await expect(
      login({ email: "auth@test.local", password: "wrong" }, "1.1.1.1", OPEN_DAY_IST),
    ).rejects.toMatchObject({ message: "Invalid email or password." });

    const tokenRes = await createTokenForUser(
      created.userId,
      { label: "phase2" },
      "1.1.1.1",
      OPEN_DAY_IST,
    );
    expect(await getUserIdFromBearer(`Bearer ${tokenRes.token}`)).toBe(created.userId);
    await revokeUserToken(created.userId, tokenRes.info.id, OPEN_DAY_IST);
    await expect(
      getUserIdFromBearer(`Bearer ${tokenRes.token}`),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    const evalRes = await createEvalToken(
      { diet: "jain", allergens: ["peanuts", "fish"], city: "bangalore", budget: 500 },
      "2.2.2.2",
      OPEN_DAY_IST,
    );
    const evalUserId = await getUserIdFromBearer(`Bearer ${evalRes.token}`);
    const evalProfile = await getProfile(evalUserId);
    expect(evalProfile.diet).toBe("jain");
    expect(evalProfile.city).toBe("Bengaluru");
    expect(evalProfile.budget).toBe(500);
    expect(evalProfile.allergens).toEqual(["fish", "peanut"]);
  });
});
