import { describe, expect, it } from "vitest";
import {
  detectAmbiguousAllergySignal,
  evaluatePriceWarnings,
  extractChatDiet,
  extractChatExclusions,
  extractMaxTotal,
  mergeChatConstraints,
  stricterDiet,
} from "@/agent/intent";

describe("chat allergy and price limit extractor (pure)", () => {
  it("extracts stated allergies and 'no X' phrases without false positives", () => {
    expect(
      extractChatExclusions(
        "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
      ),
    ).toEqual(["peanut"]);

    expect(extractChatExclusions("I am allergic to soy and milk")).toEqual([
      "dairy",
      "soy",
    ]);

    expect(extractChatExclusions("jain food, gluten-free, dairy-free")).toEqual([
      "dairy",
      "gluten",
    ]);

    expect(extractChatExclusions("no paneer and ghee please")).toEqual([
      "dairy",
      "ghee",
      "paneer",
    ]);

    expect(extractChatExclusions("no thanks, no rush, no problem")).toEqual([]);
    expect(extractChatExclusions("I am vegetarian")).toEqual([]);
    // Over-blocking prevention: exclusion signal in one clause must not scan unrelated dishes.
    expect(extractChatExclusions("egg fried rice, no hurry")).toEqual([]);
    expect(extractChatExclusions("paneer tikka, no onion")).toEqual([]);
    expect(extractChatExclusions("paneer tikka, no peanuts")).toEqual(["peanut"]);
  });

  it("handles real-world English and Hinglish allergy phrasings accurately", () => {
    expect(extractChatExclusions("I have a peanut allergy")).toEqual(["peanut"]);
    expect(extractChatExclusions("I have a peanut allergy, get me lemon rice")).toEqual([
      "peanut",
    ]);
    expect(extractChatExclusions("I have a nut allergy")).toEqual([
      "peanut",
      "tree_nut",
    ]);
    expect(extractChatExclusions("my son has a peanut allergy")).toEqual([
      "peanut",
    ]);
    expect(extractChatExclusions("mujhe peanut se allergy hai")).toEqual([
      "peanut",
    ]);
    expect(extractChatExclusions("I can't eat peanuts")).toEqual(["peanut"]);
    expect(extractChatExclusions("I don't eat egg")).toEqual(["egg"]);
    expect(extractChatExclusions("I'm lactose intolerant")).toEqual(["dairy"]);
    expect(extractChatExclusions("nothing with peanuts")).toEqual(["peanut"]);
    expect(extractChatExclusions("allergic to nuts so be careful")).toEqual([
      "peanut",
      "tree_nut",
    ]);
    expect(extractChatExclusions("peanuts make me very sick")).toEqual([
      "peanut",
    ]);
    expect(extractChatExclusions("milk gives me a rash")).toEqual(["dairy"]);
  });

  it("flags an allergy signal with no recognized allergen so Genie asks first", () => {
    expect(detectAmbiguousAllergySignal("I have an allergy, order lunch")).toBe(
      true,
    );
    expect(detectAmbiguousAllergySignal("I am allergic to something")).toBe(
      true,
    );
    expect(detectAmbiguousAllergySignal("I have a peanut allergy")).toBe(false);
    expect(detectAmbiguousAllergySignal("I am vegetarian")).toBe(false);
  });

  it("extracts price limits without confusing delivery time or ratings", () => {
    expect(
      extractMaxTotal(
        "order something spicy under 300 that arrives in 30 minutes, no peanuts",
      ),
    ).toBe(300);
    expect(extractMaxTotal("a vegetarian dinner below ₹350")).toBe(350);
    expect(extractMaxTotal("a dessert within Rs. 150")).toBe(150);
    expect(extractMaxTotal("something arriving under 30 minutes")).toBeNull();
    expect(extractMaxTotal("rated above 4 under 5 stars")).toBeNull();
  });

  it("merges chat constraints additively and evaluates price warnings", () => {
    const first = mergeChatConstraints(
      { excludeAllergens: [], maxTotal: null },
      "spicy food under 300, no peanuts",
    );
    expect(first).toEqual({ excludeAllergens: ["peanut"], maxTotal: 300 });

    const second = mergeChatConstraints(first, "also dairy-free please");
    expect(second).toEqual({
      excludeAllergens: ["dairy", "peanut"],
      maxTotal: 300,
    });

    const check = evaluatePriceWarnings({
      total: 420,
      maxTotal: 300,
      profileBudget: 400,
    });
    expect(check.exceedsChatLimit).toBe(true);
    expect(check.exceedsProfileBudget).toBe(true);
    expect(check.warnings.length).toBe(2);
  });

  it("extracts stricter diets from chat without ever loosening profile diet", () => {
    expect(extractChatDiet("I'm vegetarian today")).toBe("veg");
    expect(extractChatDiet("give me veg food")).toBe("veg");
    expect(extractChatDiet("pure veg dinner please")).toBe("veg");
    expect(extractChatDiet("make it jain")).toBe("jain");
    expect(extractChatDiet("eggetarian options")).toBe("eggetarian");
    expect(extractChatDiet("I want non-veg biryani")).toBeNull();
    expect(extractChatDiet("not vegetarian today")).toBeNull();
    // Third-party food must not change the user's own chat diet.
    expect(extractChatDiet("a veg dosa for my friend")).toBeNull();
    expect(extractChatDiet("jain thali for my colleague")).toBeNull();
    expect(extractChatDiet("a veg dosa for my friend, I'm jain")).toBe("jain");

    expect(stricterDiet("nonveg", "veg")).toBe("veg");
    expect(stricterDiet("veg", "jain")).toBe("jain");
    expect(stricterDiet("jain", "veg")).toBe("jain");
    expect(stricterDiet("jain", "nonveg")).toBe("jain");
    expect(stricterDiet("eggetarian", "veg")).toBe("veg");
  });
});
