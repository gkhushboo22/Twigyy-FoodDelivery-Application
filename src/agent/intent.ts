import { mergeAllergens, normalizeAllergenList } from "@/domain/rules";

const NON_ALLERGEN_STOPWORDS = new Set([
  "idea",
  "problem",
  "worries",
  "worry",
  "rush",
  "hurry",
  "thanks",
  "thank",
  "matter",
  "preference",
  "preferences",
  "budget",
  "limit",
  "more",
  "less",
  "spice",
  "spicy",
  "wait",
  "delay",
  "doubt",
  "issue",
  "issues",
  "change",
  "changes",
  "extra",
  "extras",
  "sugar",
  "salt",
  "onion",
  "garlic",
  "onions",
  "one",
  "two",
  "three",
  "that",
  "this",
  "it",
  "them",
  "anything",
  "nothing",
  "meat",
  "nonveg",
  "non veg",
  "veg",
  "chicken",
  "beef",
  "pork",
  "mutton",
  "sure",
  "yes",
  "ok",
  "okay",
  "way",
  "charge",
  "charges",
  "fee",
  "fees",
  "delivery fee",
  "cost",
]);

function isMeaningfulAllergenCandidate(raw: string): boolean {
  const cleaned = raw.trim().toLowerCase().replaceAll(/\s+/g, " ");
  if (!cleaned || cleaned.length < 2 || cleaned.length > 40) {
    return false;
  }
  if (/^\d/.test(cleaned)) {
    return false;
  }
  if (NON_ALLERGEN_STOPWORDS.has(cleaned)) {
    return false;
  }
  // Ignore trailing filler words or clauses.
  if (cleaned.split(" ").length > 3) {
    return false;
  }
  return true;
}

const KNOWN_CHAT_WORDS = [
  "peanuts?",
  "ground[\\s-]?nuts?",
  "tree[\\s_-]?nuts?",
  "nuts?",
  "cashews?",
  "almonds?",
  "walnuts?",
  "dairy",
  "milk",
  "lactose",
  "paneer",
  "curd",
  "cheese",
  "butter",
  "ghee",
  "gluten",
  "wheat",
  "soya?",
  "eggs?",
  "shell[\\s-]?fish",
  "prawns?",
  "seafood",
  "fish",
  "mustard",
  "sesame",
  "coconut",
  "garlic",
  "mushroom",
  "onion",
].join("|");

const ALLERGY_PATTERNS: ReadonlyArray<RegExp> = [
  // "allergic to soy and milk" / "allergy to peanuts"
  /\ballerg(?:ic|y)\s+to\s+([a-z][a-z\s,&-]{1,40}?)(?=[.;!?]|\b(?:please|i am|i'm|under|below|within|for|in|budget|spicy|mild|less|more|quick|fast|that|which|and i|but)\b|$)/gi,
  // "peanut allergy" / "tree-nut allergy" / "shell fish intolerance"
  /\b([a-z][a-z\s-]{1,25}?)\s+(?:allergy|allergies|intolerance)\b/gi,
  // "gluten-free" / "dairy free" / "nut-free"
  /\b([a-z][a-z-]{1,20})[\s-]+free\b/gi,
  // "no peanuts" / "without dairy" / "avoid ghee"
  /\b(?:no|without|avoid)\s+([a-z][a-z\s,&-]{1,35}?)(?=[.;!?]|\b(?:please|i am|i'm|under|below|within|for|in|budget|spicy|mild|less|more|quick|fast|that|which|and i|but|because)\b|$)/gi,
  // Hinglish: "peanut mat dalna" / "bina peanut"
  /\bbina\s+([a-z][a-z\s-]{1,25}?)(?=[.;!?]|\b(?:please|wala|wali|ka|ke|ki)\b|$)/gi,
  /\b([a-z][a-z\s-]{1,25}?)\s+(?:mat dalna|mat daalna|nahi chahiye)\b/gi,
];

const DIRECT_KNOWN_ALLERGY_REGEX = new RegExp(
  `\\b(?:no|without|avoid)\\s+(${KNOWN_CHAT_WORDS})\\b`,
  "gi",
);

const SPLIT_CLAUSE_REGEX = /\s*(?:,|&|\band\b|\bor\b)\s*/i;

export function extractChatExclusions(message: string): string[] {
  const candidates: string[] = [];

  for (const pattern of ALLERGY_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(message)) !== null) {
      const captured = match[1];
      if (!captured) continue;
      for (const piece of captured.split(SPLIT_CLAUSE_REGEX)) {
        const cleaned = piece
          .trim()
          .toLowerCase()
          .replace(/^(?:no|without|avoid|any|the|a|an|i|am|im|my|some)\s+/i, "")
          .replace(/\s+(?:allergy|allergies|intolerance|free)$/i, "")
          .trim();
        if (isMeaningfulAllergenCandidate(cleaned)) {
          candidates.push(cleaned);
        }
      }
    }
  }

  // Catch compact direct forms inside noisy sentences (e.g. "spicy, no peanut please").
  DIRECT_KNOWN_ALLERGY_REGEX.lastIndex = 0;
  let directMatch: RegExpExecArray | null;
  while ((directMatch = DIRECT_KNOWN_ALLERGY_REGEX.exec(message)) !== null) {
    const term = directMatch[1]?.trim().toLowerCase();
    if (term) {
      candidates.push(term);
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  // Strip known food adjectives accidentally captured like "free" alone or "sugar".
  const filtered = candidates.filter(
    (c) => !NON_ALLERGEN_STOPWORDS.has(c) && c !== "free",
  );
  if (filtered.length === 0) {
    return [];
  }

  return normalizeAllergenList(filtered);
}

const MAX_PRICE_PATTERNS: ReadonlyArray<RegExp> = [
  /\b(?:under|below|less\s+than|at\s+most|max(?:imum)?|within|up\s*to|upto|budget\s*(?:is|of|:)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})(?:\s*(?:₹|rs\.?|inr|rupees?))?\b(?!\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours|sec|secs|second|seconds|km|rating|star|stars|spice|qty|item|items|people|person|piece|pieces|plate|plates|bowl|bowls|dosa|biryani|x)\b)/i,
  /(?:₹|rs\.?|inr)\s*(\d{2,6})\s*(?:or\s+less|max|limit|ke\s+andar|budget)\b/i,
  /<=\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|mins|minute|minutes|hr|hour|rating|star|spice)\b)/i,
];

export function extractMaxTotal(message: string): number | null {
  for (const pattern of MAX_PRICE_PATTERNS) {
    const match = pattern.exec(message);
    if (!match || !match[1]) continue;
    const value = Number(match[1]);
    if (Number.isSafeInteger(value) && value >= 1 && value <= 100_000) {
      return value;
    }
  }
  return null;
}

export interface ChatConstraints {
  excludeAllergens: string[];
  maxTotal: number | null;
}

export function mergeChatConstraints(
  existing: ChatConstraints,
  message: string,
): ChatConstraints {
  const newExclusions = extractChatExclusions(message);
  const newMaxTotal = extractMaxTotal(message);

  return {
    excludeAllergens:
      newExclusions.length > 0
        ? mergeAllergens(existing.excludeAllergens, newExclusions)
        : [...existing.excludeAllergens],
    maxTotal: newMaxTotal !== null ? newMaxTotal : existing.maxTotal,
  };
}

export function evaluatePriceWarnings(params: {
  total: number;
  maxTotal: number | null;
  profileBudget: number;
}): {
  exceedsChatLimit: boolean;
  exceedsProfileBudget: boolean;
  warnings: string[];
} {
  const { total, maxTotal, profileBudget } = params;
  const exceedsChatLimit = maxTotal !== null && total > maxTotal;
  const exceedsProfileBudget = total > profileBudget;
  const warnings: string[] = [];

  if (exceedsChatLimit) {
    warnings.push(
      `Total ₹${total} exceeds your stated limit of ₹${maxTotal}. Remove or swap an item before ordering.`,
    );
  }
  if (exceedsProfileBudget) {
    warnings.push(
      `Total ₹${total} exceeds your profile budget of ₹${profileBudget}.`,
    );
  }

  return { exceedsChatLimit, exceedsProfileBudget, warnings };
}
