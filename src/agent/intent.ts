import { mergeAllergens, normalizeAllergenList } from "@/domain/rules";
import type { Diet } from "@/domain/types";

const NON_ALLERGEN_STOPWORDS = new Set([
  "i",
  "im",
  "am",
  "my",
  "me",
  "we",
  "our",
  "son",
  "daughter",
  "kid",
  "kids",
  "child",
  "wife",
  "husband",
  "friend",
  "mother",
  "father",
  "mom",
  "dad",
  "have",
  "has",
  "had",
  "get",
  "got",
  "with",
  "to",
  "of",
  "in",
  "on",
  "so",
  "be",
  "very",
  "really",
  "severe",
  "mild",
  "food",
  "bad",
  "se",
  "mujhe",
  "hai",
  "hoon",
  "the",
  "a",
  "an",
  "some",
  "any",
  "all",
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
  "something",
  "everything",
  "stuff",
  "ingredient",
  "ingredients",
  "no",
  "not",
  "without",
  "avoid",
  "meat",
  "nonveg",
  "non veg",
  "veg",
  "vegetarian",
  "vegan",
  "jain",
  "eggetarian",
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
  "free",
  "bina",
  "mat",
  "nahi",
  "careful",
  "please",
  "also",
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
  if (cleaned.split(" ").length > 3) {
    return false;
  }
  return true;
}

const KNOWN_CHAT_WORD_LIST = [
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
];

const KNOWN_ALLERGEN_SCAN_REGEX = new RegExp(
  `\\b(${KNOWN_CHAT_WORD_LIST.join("|")})\\b`,
  "gi",
);

const ALLERGY_SIGNAL_REGEX =
  /\b(?:allerg(?:y|ies|ic)|intoleran(?:t|ce)|can't\s+eat|cant\s+eat|cannot\s+eat|don't\s+eat|dont\s+eat|do\s+not\s+eat|nothing\s+with|no|without|avoid|bina|mat|nahi)\b|[\s-]free\b/i;

const STRONG_ALLERGY_SIGNAL_REGEX =
  /\b(?:allerg(?:y|ies|ic)|intoleran(?:t|ce)|can't\s+eat|cant\s+eat|cannot\s+eat|don't\s+eat|dont\s+eat|do\s+not\s+eat)\b/i;

const UNKNOWN_ALLERGEN_PATTERNS: ReadonlyArray<RegExp> = [
  // "allergic to <term>" / "allergy to <term>"
  /\ballerg(?:ic|y)\s+to\s+([a-z][a-z\s,&-]{1,40}?)(?=[.;!?]|\b(?:please|i am|i'm|under|below|within|for|in|budget|spicy|mild|less|more|quick|fast|that|which|and i|but|so)\b|$)/gi,
  // "<term> allergy" / "<term> intolerance" (strips leading words like "have a")
  /\b([a-z][a-z\s-]{1,35}?)\s+(?:allergy|allergies|intolerance|intolerant)\b/gi,
  // "can't eat <term>" / "don't eat <term>"
  /\b(?:can't|cant|cannot|don't|dont|do\s+not)\s+eat\s+([a-z][a-z\s,&-]{1,35}?)(?=[.;!?]|\b(?:please|i am|i'm|under|below|within|for|in|budget|spicy|mild|so|but|because)\b|$)/gi,
  // "nothing with <term>" / "no <term>" / "without <term>" / "avoid <term>"
  /\b(?:nothing\s+with|no|without|avoid|bina)\s+([a-z][a-z\s,&-]{1,35}?)(?=[.;!?]|\b(?:please|i am|i'm|under|below|within|for|in|budget|spicy|mild|less|more|quick|fast|that|which|and i|but|because|so)\b|$)/gi,
  // "<term>-free" / "<term> free"
  /\b([a-z][a-z-]{1,20})[\s-]+free\b/gi,
  // Hinglish: "<term> mat dalna" / "<term> nahi chahiye" / "<term> se allergy"
  /\b([a-z][a-z-]{1,20})\s+(?:se\s+allergy|mat\s+dalna|mat\s+daalna|mat|nahi\s+chahiye)\b/gi,
];

const SPLIT_CLAUSE_REGEX = /\s*(?:,|&|\band\b|\bor\b)\s*/i;

function stripLeadingNoise(raw: string): string {
  const words = raw
    .trim()
    .toLowerCase()
    .replaceAll(/\s+/g, " ")
    .split(" ")
    .filter((w) => w.length > 0);

  let start = 0;
  while (start < words.length && NON_ALLERGEN_STOPWORDS.has(words[start]!)) {
    start += 1;
  }
  let end = words.length;
  while (end > start && NON_ALLERGEN_STOPWORDS.has(words[end - 1]!)) {
    end -= 1;
  }

  return words.slice(start, end).join(" ");
}

export function extractChatExclusions(message: string): string[] {
  if (!ALLERGY_SIGNAL_REGEX.test(message)) {
    return [];
  }

  const candidates: string[] = [];

  // 1. Always scan the full message for every known allergen word or synonym
  //    whenever any allergy/exclusion signal is present.
  KNOWN_ALLERGEN_SCAN_REGEX.lastIndex = 0;
  let knownMatch: RegExpExecArray | null;
  while ((knownMatch = KNOWN_ALLERGEN_SCAN_REGEX.exec(message)) !== null) {
    const term = knownMatch[1]?.trim().toLowerCase();
    if (term) {
      candidates.push(term);
    }
  }

  // 2. Also capture unknown/custom allergen words in explicit exclusion patterns
  //    so non-standard terms (e.g. "kiwi allergy", "no sesame oil") are never dropped.
  for (const pattern of UNKNOWN_ALLERGEN_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(message)) !== null) {
      const captured = match[1];
      if (!captured) continue;
      for (const piece of captured.split(SPLIT_CLAUSE_REGEX)) {
        const cleaned = stripLeadingNoise(
          piece.replace(/\s+(?:allergy|allergies|intolerance|intolerant|free)$/i, ""),
        );
        if (isMeaningfulAllergenCandidate(cleaned)) {
          // Skip multi-word phrases containing filler unless already a known synonym.
          const words = cleaned.split(" ");
          if (words.length === 1 || cleaned === "tree nut" || cleaned === "shell fish" || cleaned === "ground nut") {
            candidates.push(cleaned);
          }
        }
      }
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  const filtered = candidates.filter(
    (c) => !NON_ALLERGEN_STOPWORDS.has(c) && c !== "free",
  );
  if (filtered.length === 0) {
    return [];
  }

  return normalizeAllergenList(filtered);
}

/**
 * True when the user clearly states an allergy/intolerance/can't-eat signal
 * but no recognizable allergen word was extracted (so Genie must ask first).
 */
export function detectAmbiguousAllergySignal(message: string): boolean {
  if (!STRONG_ALLERGY_SIGNAL_REGEX.test(message)) {
    return false;
  }
  return extractChatExclusions(message).length === 0;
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

const DIET_STRICTNESS: Record<Diet, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

export function stricterDiet(
  base: Diet,
  ...candidates: ReadonlyArray<Diet | null | undefined>
): Diet {
  let best = base;
  for (const candidate of candidates) {
    if (candidate && DIET_STRICTNESS[candidate] > DIET_STRICTNESS[best]) {
      best = candidate;
    }
  }
  return best;
}

export function extractChatDiet(message: string): Diet | null {
  const lower = message.toLowerCase();

  // Check strictest first. Ignore explicit negations like "not jain" / "not veg".
  if (
    /\bjain\b/.test(lower) &&
    !/\b(?:not|no)\s+jain\b/.test(lower)
  ) {
    return "jain";
  }

  // Strip "non-veg" / "non veg" / "nonveg" / "not veg" / "not vegetarian" before matching veg.
  const withoutNonVeg = lower
    .replaceAll(/\bnon[\s-]*veg(?:etarian)?\b/g, " ")
    .replaceAll(/\bnot\s+(?:a\s+)?veg(?:etarian)?\b/g, " ")
    .replaceAll(/\bno\s+veg\b/g, " ");

  if (/\b(?:vegetarian|veg|shakahari|pure\s+veg)\b/.test(withoutNonVeg)) {
    return "veg";
  }

  if (/\beggetarian\b/.test(lower) && !/\bnot\s+(?:an?\s+)?eggetarian\b/.test(lower)) {
    return "eggetarian";
  }

  return null;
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
