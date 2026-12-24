export interface PendingConfirmation {
  confirmationId: string;
  total: number;
  restaurantId: string;
  restaurantName: string;
  address: string;
  etaMinutes: number;
  items: Array<{
    dishId: string;
    name: string;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
  }>;
  warnings: string[];
  requiresLargeOrderConfirmation: boolean;
  /** True after the server's first >₹2,000 rejection prompted the user a second time. */
  largeOrderSecondPromptShown: boolean;
  createdAt: string;
  expiresAt: string;
}

export type ConfirmationClassification = "yes" | "not_yes";

const CLEAR_YES_PATTERNS: ReadonlyArray<RegExp> = [
  /^(?:yes|y|yep|yeah|yup|sure|ok|okay|confirm|confirmed|proceed|go ahead|do it|place it|order it|place order|place the order|confirm order|confirm it|haan|haanji|han|ha|ji haan)$/,
  /^(?:yes|yep|yeah|yup|ok|okay|sure|haan|haanji|han|ha)\s+(?:please|confirm|confirmed|proceed|go ahead|place it|order it|place order|place the order|confirm order|confirm it|do it|kar do|kardo|bhej do)$/,
  /^(?:confirm|place order|place the order|place it|proceed|go ahead)\s+(?:please|now|yes)$/,
  /^(?:yes|haan)\s+(?:i confirm|i agree|that looks good|looks good|confirm please|place it please)$/,
];

const DISQUALIFYING_PATTERN =
  /\?|\b(?:but|except|however|though|although|instead|wait|hold on|maybe|not|no|nope|nah|nahi|dont|don't|stop|cancel|change|swap|replace|remove|delete|add|more|less|without|allergic|allergy|under|below|make it|actually|also|only|if|unless|what|which|how|why|when|who|where)\b/i;

export function classifyConfirmationMessage(
  rawMessage: string,
): ConfirmationClassification {
  const trimmed = rawMessage.trim();
  if (!trimmed) {
    return "not_yes";
  }

  if (DISQUALIFYING_PATTERN.test(trimmed)) {
    return "not_yes";
  }

  const normalized = trimmed
    .toLowerCase()
    .replaceAll(/[.,!]+/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();

  if (CLEAR_YES_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "yes";
  }

  return "not_yes";
}

export type GateDecision =
  | { action: "none" }
  | { action: "expired"; reason: string }
  | { action: "clear_pending" }
  | {
      action: "require_large_order_second_yes";
      confirmationId: string;
      total: number;
    }
  | {
      action: "place_order";
      confirmationId: string;
      acknowledgeLargeOrder: boolean;
    };

export const LARGE_ORDER_GATE_THRESHOLD = 2000;

export function decideConfirmationAction(params: {
  pending: PendingConfirmation | null;
  userMessage: string;
  now: Date;
}): GateDecision {
  const { pending, userMessage, now } = params;
  if (!pending) {
    return { action: "none" };
  }

  const expiresAtMs = new Date(pending.expiresAt).getTime();
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now.getTime()) {
    return {
      action: "expired",
      reason: "Your order preview expired after 5 minutes. I can prepare a fresh preview.",
    };
  }

  if (classifyConfirmationMessage(userMessage) !== "yes") {
    return { action: "clear_pending" };
  }

  const isLargeOrder =
    pending.requiresLargeOrderConfirmation ||
    pending.total > LARGE_ORDER_GATE_THRESHOLD;

  if (isLargeOrder && !pending.largeOrderSecondPromptShown) {
    return {
      action: "require_large_order_second_yes",
      confirmationId: pending.confirmationId,
      total: pending.total,
    };
  }

  return {
    action: "place_order",
    confirmationId: pending.confirmationId,
    acknowledgeLargeOrder: isLargeOrder,
  };
}

export function shouldClearPendingOnTool(toolName: string): boolean {
  return toolName === "add_to_cart";
}

const CLEAR_CANCEL_YES_PATTERNS: ReadonlyArray<RegExp> = [
  /^(?:yes|y|yep|yeah|yup|sure|ok|okay|confirm|confirmed|proceed|go ahead|do it|cancel|cancel it|cancel order|cancel the order|cancel my order|haan|haanji|han|ha|ji haan)$/,
  /^(?:yes|yep|yeah|yup|ok|okay|sure|haan|haanji|han|ha)\s+(?:please|confirm|confirmed|proceed|go ahead|cancel|cancel it|cancel order|cancel the order|cancel my order|do it|(?:cancel\s+)?(?:it\s+)?(?:kar do|kardo))$/,
  /^(?:cancel|cancel it|cancel order|cancel the order|cancel my order)\s+(?:please|now|yes|kar do|kardo)$/,
];

const CANCEL_DISQUALIFYING_PATTERN =
  /\?|\b(?:but|except|however|though|although|instead|wait|hold on|maybe|not|no|nope|nah|nahi|dont|don't|stop|keep|never mind|nevermind|what|which|how|why|when|who|where)\b/i;

export function classifyCancelConfirmationMessage(
  rawMessage: string,
): ConfirmationClassification {
  const trimmed = rawMessage.trim();
  if (!trimmed) {
    return "not_yes";
  }

  if (CANCEL_DISQUALIFYING_PATTERN.test(trimmed)) {
    return "not_yes";
  }

  const normalized = trimmed
    .toLowerCase()
    .replaceAll(/[.,!]+/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();

  if (CLEAR_CANCEL_YES_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return "yes";
  }

  return "not_yes";
}
