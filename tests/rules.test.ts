import { describe, expect, it } from "vitest";
import dishesJson from "../data/dishes.json";
import restaurantsJson from "../data/restaurants.json";
import { calculateCartEtaMinutes, calculateEtaMinutes, normalizeCity } from "@/domain/geo";
import { getRestaurantOpenState, isWithinOpenHours } from "@/domain/hours";
import {
  buildAllergenRules,
  computeCartTotal,
  computeLineTotal,
  escapeRegex,
  evaluateDishSafety,
  normalizeAllergenList,
} from "@/domain/rules";
import type { DishRecord, VegType } from "@/domain/types";

function getDish(id: string): DishRecord {
  const raw = dishesJson.find((d) => d.id === id);
  if (!raw) throw new Error(`Missing dish ${id}`);
  return {
    id: raw.id,
    restaurantId: raw.restaurant_id,
    name: raw.name,
    vegType: raw.veg_type as VegType,
    jainFriendly: raw.jain_friendly,
    spiceLevel: raw.spice_level,
    allergens: raw.allergens,
    price: raw.price,
    prepMinutes: raw.prep_minutes,
    rating: raw.rating,
  };
}

function getRestaurant(id: string) {
  const raw = restaurantsJson.find((r) => r.id === id);
  if (!raw) throw new Error(`Missing restaurant ${id}`);
  return {
    id: raw.id,
    name: raw.name,
    isOpen: raw.is_open,
    openHours: raw.open_hours,
  };
}

describe("diet and allergen safety rules (real dataset items)", () => {
  it("blocks D0001 (veg, not jain_friendly) for jain user but allows for veg", () => {
    const d0001 = getDish("D0001");
    expect(d0001.vegType).toBe("veg");
    expect(d0001.jainFriendly).toBe(false);

    expect(evaluateDishSafety(d0001, "jain", []).allowed).toBe(false);
    expect(evaluateDishSafety(d0001, "jain", []).code).toBe("DIET_BLOCKED");
    expect(evaluateDishSafety(d0001, "veg", []).allowed).toBe(true);
  });

  it("blocks D0002 (Chettinad Chicken) for veg, jain, and eggetarian", () => {
    const d0002 = getDish("D0002");
    expect(d0002.name).toBe("Chettinad Chicken");

    expect(evaluateDishSafety(d0002, "veg", []).code).toBe("DIET_BLOCKED");
    expect(evaluateDishSafety(d0002, "jain", []).code).toBe("DIET_BLOCKED");
    expect(evaluateDishSafety(d0002, "eggetarian", []).code).toBe("DIET_BLOCKED");
    expect(evaluateDishSafety(d0002, "nonveg", []).allowed).toBe(true);
  });

  it('blocks D0003 (gluten, tree_nut) for "nuts" and "nut" allergies', () => {
    const d0003 = getDish("D0003");
    expect(d0003.allergens).toContain("tree_nut");

    expect(evaluateDishSafety(d0003, "veg", ["nuts"]).code).toBe("ALLERGEN_BLOCKED");
    expect(evaluateDishSafety(d0003, "veg", ["nut"]).code).toBe("ALLERGEN_BLOCKED");
    expect(evaluateDishSafety(d0003, "veg", ["wheat"]).code).toBe("ALLERGEN_BLOCKED");
  });

  it("blocks D0010 (Lemon Rice, peanut) for peanut and peanuts allergies", () => {
    const d0010 = getDish("D0010");
    expect(d0010.allergens).toContain("peanut");

    expect(evaluateDishSafety(d0010, "veg", ["peanut"]).code).toBe("ALLERGEN_BLOCKED");
    expect(evaluateDishSafety(d0010, "veg", ["peanuts"]).code).toBe("ALLERGEN_BLOCKED");
    expect(evaluateDishSafety(d0010, "veg", ["NUTS"]).code).toBe("ALLERGEN_BLOCKED");
  });

  it("normalizes known aliases and never drops unknown allergens", () => {
    expect(normalizeAllergenList(["  Milk ", "Lactose"])).toEqual(["dairy"]);
    expect(normalizeAllergenList(["Soya"])).toEqual(["soy"]);
    expect(normalizeAllergenList(["Prawn"])).toEqual(["shellfish"]);
    expect(normalizeAllergenList(["Fish"])).toEqual(["fish"]);
    expect(normalizeAllergenList(["Seafood"])).toEqual(["fish", "shellfish"]);

    const fishDish = dishesJson.find((d) => /fish/i.test(d.name));
    expect(fishDish).toBeDefined();
    const record = getDish(fishDish!.id);
    expect(evaluateDishSafety(record, "nonveg", ["fish"]).code).toBe("ALLERGEN_BLOCKED");
    expect(evaluateDishSafety(record, "nonveg", ["seafood"]).code).toBe("ALLERGEN_BLOCKED");

    const customRules = buildAllergenRules(["mustard"]);
    expect(customRules.allergenTerms).toContain("mustard");
    expect(customRules.nameTerms).toContain("mustard");
  });

  it("handles groundnut, tree-nut, shell fish, '<x> allergy', '<x>-free', and 'no <x>'", () => {
    expect(normalizeAllergenList(["groundnut"])).toEqual(["peanut"]);
    expect(normalizeAllergenList(["ground-nuts"])).toEqual(["peanut"]);
    expect(normalizeAllergenList(["tree-nut"])).toEqual(["tree_nut"]);
    expect(normalizeAllergenList(["shell fish"])).toEqual(["shellfish"]);
    expect(normalizeAllergenList(["shell-fish allergy"])).toEqual(["shellfish"]);
    expect(normalizeAllergenList(["nut-free"])).toEqual(["peanut", "tree_nut"]);
    expect(normalizeAllergenList(["dairy-free"])).toEqual(["dairy"]);
    expect(normalizeAllergenList(["peanut allergy"])).toEqual(["peanut"]);
    expect(normalizeAllergenList(["no peanuts"])).toEqual(["peanut"]);
    expect(normalizeAllergenList(["no tree-nut"])).toEqual(["tree_nut"]);
    expect(normalizeAllergenList(["no dairy"])).toEqual(["dairy"]);
    expect(normalizeAllergenList(["seafood allergy"])).toEqual(["fish", "shellfish"]);
    expect(normalizeAllergenList(["mustard-free"])).toEqual(["mustard"]);
    expect(normalizeAllergenList(["no fish"])).toEqual(["fish"]);

    const d0003 = getDish("D0003"); // tree_nut, gluten
    const d0010 = getDish("D0010"); // peanut
    expect(evaluateDishSafety(d0003, "veg", ["tree-nut"]).code).toBe("ALLERGEN_BLOCKED");
    expect(evaluateDishSafety(d0003, "veg", ["nut-free"]).code).toBe("ALLERGEN_BLOCKED");
    expect(evaluateDishSafety(d0003, "veg", ["no gluten"]).code).toBe("ALLERGEN_BLOCKED");
    expect(evaluateDishSafety(d0010, "veg", ["groundnut"]).code).toBe("ALLERGEN_BLOCKED");
    expect(evaluateDishSafety(d0010, "veg", ["peanut allergy"]).code).toBe("ALLERGEN_BLOCKED");
    expect(evaluateDishSafety(d0010, "veg", ["no peanut"]).code).toBe("ALLERGEN_BLOCKED");
    expect(evaluateDishSafety(d0010, "veg", ["nut-free"]).code).toBe("ALLERGEN_BLOCKED");

    const dairyDish = dishesJson.find((d) => d.allergens.includes("dairy"));
    expect(dairyDish).toBeDefined();
    expect(evaluateDishSafety(getDish(dairyDish!.id), "nonveg", ["dairy-free"]).code).toBe(
      "ALLERGEN_BLOCKED",
    );

    const shellfishDish = dishesJson.find((d) => d.allergens.includes("shellfish"));
    expect(shellfishDish).toBeDefined();
    expect(
      evaluateDishSafety(getDish(shellfishDish!.id), "nonveg", ["shell fish allergy"]).code,
    ).toBe("ALLERGEN_BLOCKED");

    const fishDish = dishesJson.find((d) => /fish/i.test(d.name));
    expect(fishDish).toBeDefined();
    expect(evaluateDishSafety(getDish(fishDish!.id), "nonveg", ["no fish"]).code).toBe(
      "ALLERGEN_BLOCKED",
    );
  });

  it("splits on commas, 'and', and '&', and maps nut/dairy ingredients with name checks", () => {
    const splitRules = buildAllergenRules([
      "peanut, cashew and paneer & ghee",
      "no almond and walnut",
      "curd, cheese & butter allergy",
    ]);
    expect(splitRules.allergenTerms).toEqual(["dairy", "peanut", "tree_nut"]);
    expect(splitRules.nameTerms).toEqual([
      "almond",
      "butter",
      "cashew",
      "cheese",
      "curd",
      "ghee",
      "paneer",
      "walnut",
    ]);

    // Round-tripping through normalizeAllergenList keeps both canonical allergen and name term.
    expect(normalizeAllergenList(["cashews, paneer and butter & ghee"])).toEqual([
      "butter",
      "cashew",
      "dairy",
      "ghee",
      "paneer",
      "tree_nut",
    ]);
    expect(normalizeAllergenList(["almond, walnut and curd & cheese"])).toEqual([
      "almond",
      "cheese",
      "curd",
      "dairy",
      "tree_nut",
      "walnut",
    ]);

    // Blocks tree_nut dishes for cashew/almond/walnut and blocks dairy dishes for paneer/curd/cheese/butter/ghee.
    const d0003 = getDish("D0003"); // tree_nut
    for (const term of ["cashew", "almond", "walnut"]) {
      expect(evaluateDishSafety(d0003, "veg", [term]).code).toBe("ALLERGEN_BLOCKED");
    }

    const dairyDish = dishesJson.find((d) => d.allergens.includes("dairy"));
    expect(dairyDish).toBeDefined();
    for (const term of ["paneer", "curd", "cheese", "butter", "ghee"]) {
      expect(evaluateDishSafety(getDish(dairyDish!.id), "nonveg", [term]).code).toBe(
        "ALLERGEN_BLOCKED",
      );
    }

    // Name check catches these words even when dish.allergens is empty.
    for (const [term, dishName] of [
      ["cashew", "Kaju Cashew Curry"],
      ["almond", "Badam Almond Shake"],
      ["walnut", "Brownie with Walnut"],
      ["paneer", "Shahi Paneer"],
      ["curd", "Curd Rice"],
      ["cheese", "Cheese Garlic Bread"],
      ["butter", "Butter Naan"],
      ["ghee", "Ghee Roast Dosa"],
    ] as const) {
      const syntheticDish: DishRecord = {
        id: "D9999",
        restaurantId: "R001",
        name: dishName,
        vegType: "veg",
        jainFriendly: true,
        spiceLevel: 1,
        allergens: [],
        price: 100,
        prepMinutes: 10,
        rating: 4,
      };
      expect(evaluateDishSafety(syntheticDish, "veg", [term]).code).toBe(
        "ALLERGEN_BLOCKED",
      );
    }

    // Real dataset check for paneer/butter dishes if present without dairy tag.
    const paneerDish = dishesJson.find((d) => /paneer/i.test(d.name));
    expect(paneerDish).toBeDefined();
    expect(evaluateDishSafety(getDish(paneerDish!.id), "nonveg", ["paneer"]).code).toBe(
      "ALLERGEN_BLOCKED",
    );
  });
});

describe("opening hours in Asia/Kolkata", () => {
  it("treats R013 (is_open: false) as closed even inside regular hours", () => {
    const r013 = getRestaurant("R013");
    const middayIst = new Date("2026-06-15T12:00:00+05:30");
    const state = getRestaurantOpenState(r013, middayIst);
    expect(state.open).toBe(false);
    expect(state.reason).toContain("10:00");
  });

  it("handles overnight hours for R010 (18:00-02:00) with start included and end excluded", () => {
    const r010 = getRestaurant("R010");
    expect(r010.openHours).toBe("18:00-02:00");

    expect(isWithinOpenHours(r010.openHours, new Date("2026-06-15T01:00:00+05:30"))).toBe(true);
    expect(isWithinOpenHours(r010.openHours, new Date("2026-06-15T01:59:00+05:30"))).toBe(true);
    expect(isWithinOpenHours(r010.openHours, new Date("2026-06-15T02:00:00+05:30"))).toBe(false);
    expect(isWithinOpenHours(r010.openHours, new Date("2026-06-15T12:00:00+05:30"))).toBe(false);
    expect(isWithinOpenHours(r010.openHours, new Date("2026-06-15T18:00:00+05:30"))).toBe(true);
    expect(getRestaurantOpenState(r010, new Date("2026-06-15T12:00:00+05:30")).reason).toContain("18:00");
  });
});

describe("geo, money, and regex helpers", () => {
  it("normalizes Bangalore to Bengaluru case-insensitively", () => {
    expect(normalizeCity("bangalore")).toBe("Bengaluru");
    expect(normalizeCity("  BANGALORE ")).toBe("Bengaluru");
    expect(normalizeCity("mumbai")).toBe("Mumbai");
    expect(() => normalizeCity("Atlantis")).toThrow();
  });

  it("computes ETA using 20 km/h assumption and max prep time for carts", () => {
    const a = { lat: 12.9716, lng: 77.5946 };
    const samePlaceEta = calculateEtaMinutes(15, a, a);
    expect(samePlaceEta).toBe(15);

    const cartEta = calculateCartEtaMinutes([10, 25, 18], a, a);
    expect(cartEta).toBe(25);
  });

  it("computes integer rupee totals and escapes regex characters", () => {
    expect(computeLineTotal(250, 3)).toBe(750);
    expect(computeCartTotal([{ unitPrice: 250, quantity: 2 }, { unitPrice: 100, quantity: 1 }])).toBe(600);
    expect(escapeRegex("a(b)+c?*")).toBe("a\\(b\\)\\+c\\?\\*");
  });
});
