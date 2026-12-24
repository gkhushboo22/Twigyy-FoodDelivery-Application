import { describe, expect, it } from "vitest";
import {
  evaluatePriceWarnings,
  extractChatExclusions,
  extractMaxTotal,
  mergeChatConstraints,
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
});
