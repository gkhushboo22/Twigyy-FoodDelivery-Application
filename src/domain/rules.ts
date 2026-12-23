import { AppError } from "@/domain/errors";
import {
  KNOWN_ALLERGENS,
  type Diet,
  type DishRecord,
  type KnownAllergen,
  type VegType,
} from "@/domain/types";

const KNOWN_ALLERGEN_SET: ReadonlySet<string> = new Set<string>(KNOWN_ALLERGENS);

const ALLERGEN_ALIASES: Record<string, readonly string[]> = {
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  "ground nut": ["peanut"],
  "ground nuts": ["peanut"],
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  "tree nut": ["tree_nut"],
  "tree nuts": ["tree_nut"],
  treenut: ["tree_nut"],
  treenuts: ["tree_nut"],
  tree_nut: ["tree_nut"],
  tree_nuts: ["tree_nut"],
  milk: ["dairy"],
  lactose: ["dairy"],
  dairy: ["dairy"],
  wheat: ["gluten"],
  gluten: ["gluten"],
  soy: ["soy"],
  soya: ["soy"],
  egg: ["egg"],
  eggs: ["egg"],
  shellfish: ["shellfish"],
  "shell fish": ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  seafood: ["shellfish"],
};

const ALLERGEN_AND_NAME_ALIASES: Record<
  string,
  { allergens: readonly string[]; nameTerms: readonly string[] }
> = {
  seafood: { allergens: ["shellfish"], nameTerms: ["fish"] },
  cashew: { allergens: ["tree_nut"], nameTerms: ["cashew"] },
  cashews: { allergens: ["tree_nut"], nameTerms: ["cashew"] },
  almond: { allergens: ["tree_nut"], nameTerms: ["almond"] },
  almonds: { allergens: ["tree_nut"], nameTerms: ["almond"] },
  walnut: { allergens: ["tree_nut"], nameTerms: ["walnut"] },
  walnuts: { allergens: ["tree_nut"], nameTerms: ["walnut"] },
  paneer: { allergens: ["dairy"], nameTerms: ["paneer"] },
  curd: { allergens: ["dairy"], nameTerms: ["curd"] },
  cheese: { allergens: ["dairy"], nameTerms: ["cheese"] },
  butter: { allergens: ["dairy"], nameTerms: ["butter"] },
  ghee: { allergens: ["dairy"], nameTerms: ["ghee"] },
};

const ALLERGEN_SPLIT_REGEX = /\s*(?:,|&|\band\b)\s*/i;

export interface NormalizedAllergenRules {
  /** All canonical terms to compare against dish.allergens */
  allergenTerms: string[];
  /** Non-standard terms (plus specific ingredient words) to also check in dish names */
  nameTerms: string[];
}

export function normalizeAllergenTerm(raw: string): string {
  let cleaned = raw
    .trim()
    .toLowerCase()
    .replaceAll(/[-–—]+/g, " ")
    .replaceAll(/\s+/g, " ");

  let previous: string;
  do {
    previous = cleaned;
    cleaned = cleaned
      .replace(/^(?:no|without|avoid|allergic to)\s+/, "")
      .replace(/\s+(?:allergy|allergies|intolerance|free)$/, "")
      .trim();
  } while (cleaned !== previous);

  return cleaned;
}

export function buildAllergenRules(rawAllergens: readonly string[]): NormalizedAllergenRules {
  const allergenSet = new Set<string>();
  const nameSet = new Set<string>();

  for (const raw of rawAllergens) {
    const parts = raw.split(ALLERGEN_SPLIT_REGEX);
    for (const part of parts) {
      const cleaned = normalizeAllergenTerm(part);
      if (!cleaned) continue;

      const withName = ALLERGEN_AND_NAME_ALIASES[cleaned];
      if (withName) {
        for (const term of withName.allergens) {
          allergenSet.add(term);
        }
        for (const nameTerm of withName.nameTerms) {
          nameSet.add(nameTerm);
        }
        continue;
      }

      const mapped = ALLERGEN_ALIASES[cleaned];
      if (mapped) {
        for (const term of mapped) {
          allergenSet.add(term);
        }
        continue;
      }

      // Never silently drop an unknown allergen.
      allergenSet.add(cleaned);
      if (!KNOWN_ALLERGEN_SET.has(cleaned)) {
        nameSet.add(cleaned);
      }
    }
  }

  return {
    allergenTerms: [...allergenSet].sort(),
    nameTerms: [...nameSet].sort(),
  };
}

export function normalizeAllergenList(rawAllergens: readonly string[]): string[] {
  const rules = buildAllergenRules(rawAllergens);
  const combined = new Set<string>([...rules.allergenTerms, ...rules.nameTerms]);
  // Preserve "seafood" intent without dropping "fish" matching when re-loaded from DB:
  // since "fish" is explicitly stored whenever "seafood" is passed, reloading stays identical.
  return [...combined].sort();
}

export function mergeAllergens(
  ...groups: ReadonlyArray<readonly string[]>
): string[] {
  const merged: string[] = [];
  for (const group of groups) {
    for (const item of group) {
      merged.push(item);
    }
  }
  return normalizeAllergenList(merged);
}

export function isKnownAllergen(term: string): term is KnownAllergen {
  return KNOWN_ALLERGEN_SET.has(term);
}

export function isDietAllowed(
  diet: Diet,
  dish: Pick<DishRecord, "vegType" | "jainFriendly">,
): boolean {
  switch (diet) {
    case "veg":
      return dish.vegType === "veg";
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly;
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
  }
}

export function getDietBlockReason(
  diet: Diet,
  dish: Pick<DishRecord, "vegType" | "jainFriendly">,
): string | null {
  if (isDietAllowed(diet, dish)) {
    return null;
  }

  if (diet === "jain") {
    if (dish.vegType !== "veg") {
      return `Blocked for jain diet (dish is ${dish.vegType}).`;
    }
    return "Blocked for jain diet (dish is not Jain-friendly).";
  }

  return `Blocked for ${diet} diet (dish is ${dish.vegType}).`;
}

export function findBlockedAllergen(
  dish: Pick<DishRecord, "name" | "allergens">,
  rules: NormalizedAllergenRules,
): string | null {
  if (rules.allergenTerms.length === 0 && rules.nameTerms.length === 0) {
    return null;
  }

  const dishAllergens = new Set(
    dish.allergens.map((item) => normalizeAllergenTerm(item)),
  );

  for (const term of rules.allergenTerms) {
    if (dishAllergens.has(term)) {
      return term;
    }
  }

  const dishNameLower = dish.name.toLowerCase();
  for (const term of rules.nameTerms) {
    if (dishNameLower.includes(term)) {
      return term;
    }
  }

  return null;
}

export interface DishSafetyResult {
  allowed: boolean;
  code: "DIET_BLOCKED" | "ALLERGEN_BLOCKED" | null;
  reason: string | null;
  matchedAllergen?: string;
}

export function evaluateDishSafety(
  dish: Pick<DishRecord, "name" | "vegType" | "jainFriendly" | "allergens">,
  diet: Diet,
  blockedAllergens: readonly string[],
): DishSafetyResult {
  const dietReason = getDietBlockReason(diet, dish);
  if (dietReason) {
    return {
      allowed: false,
      code: "DIET_BLOCKED",
      reason: dietReason,
    };
  }

  const rules = buildAllergenRules(blockedAllergens);
  const matched = findBlockedAllergen(dish, rules);
  if (matched) {
    return {
      allowed: false,
      code: "ALLERGEN_BLOCKED",
      reason: `Blocked due to allergen restriction: ${matched}.`,
      matchedAllergen: matched,
    };
  }

  return { allowed: true, code: null, reason: null };
}

export function assertDishAllowed(
  dish: Pick<DishRecord, "id" | "name" | "vegType" | "jainFriendly" | "allergens">,
  diet: Diet,
  blockedAllergens: readonly string[],
): void {
  const result = evaluateDishSafety(dish, diet, blockedAllergens);
  if (!result.allowed && result.code && result.reason) {
    throw new AppError(result.code, result.reason, {
      dishId: dish.id,
      ...(result.matchedAllergen ? { allergen: result.matchedAllergen } : {}),
    });
  }
}

export function escapeRegex(input: string): string {
  return input.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function assertIntegerRupees(amount: number, label = "amount"): number {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      `${label} must be a non-negative integer number of rupees.`,
    );
  }
  return amount;
}

export function computeLineTotal(unitPrice: number, quantity: number): number {
  assertIntegerRupees(unitPrice, "unitPrice");
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new AppError(
      "VALIDATION_ERROR",
      "quantity must be an integer between 1 and 50.",
    );
  }
  return assertIntegerRupees(unitPrice * quantity, "lineTotal");
}

export function computeCartTotal(
  items: ReadonlyArray<{ unitPrice: number; quantity: number }>,
): number {
  let total = 0;
  for (const item of items) {
    total += computeLineTotal(item.unitPrice, item.quantity);
  }
  return assertIntegerRupees(total, "total");
}

export function isVegTypeAllowedForFilter(
  vegType: VegType,
  vegOnly: boolean | undefined,
): boolean {
  if (!vegOnly) {
    return true;
  }
  return vegType === "veg";
}
