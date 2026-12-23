import { isAppError } from "@/domain/errors";
import type { ErrorCode } from "@/domain/types";

const NEXT_STEP_BY_CODE: Partial<Record<ErrorCode, string>> = {
  ALLERGEN_BLOCKED:
    "Do not add or order this dish. Choose a safe alternative from search_restaurants or get_menu.",
  DIET_BLOCKED:
    "Do not add or order this dish. Choose a dish that matches the user's diet.",
  RESTAURANT_CLOSED:
    "Choose an open restaurant via search_restaurants, or tell the user when this restaurant opens.",
  DIFFERENT_RESTAURANT:
    "Ask the user before calling add_to_cart with replace_cart: true.",
  CART_EMPTY:
    "Add at least one safe dish with add_to_cart before previewing or ordering.",
  CONFIRMATION_INVALID:
    "Call preview_order again, show the summary to the user, and ask for a clear yes before calling place_order.",
  CONFIRMATION_EXPIRED:
    "Call preview_order again to get a fresh confirmation_id and ask the user to confirm.",
  CART_CHANGED:
    "Call preview_order again because the cart, prices, or address changed, then ask the user to confirm.",
  LARGE_ORDER_NOT_ACKNOWLEDGED:
    "Tell the user the total exceeds ₹2,000 and ask for a second explicit yes before calling place_order with acknowledge_large_order: true.",
  CANNOT_CANCEL:
    "Orders can only be cancelled while PLACED or ACCEPTED. Inform the user of the current status.",
  NOT_FOUND:
    "Check the ID via search_restaurants, get_menu, or track_order. Never guess IDs.",
  UNAUTHORIZED:
    "Provide a valid Authorization: Bearer <token> header.",
  VALIDATION_ERROR:
    "Fix the invalid field values and retry.",
  RATE_LIMITED:
    "Wait briefly before retrying.",
};

export function toToolSuccess<T extends Record<string, unknown>>(
  structuredContent: T,
  text: string,
) {
  return {
    content: [{ type: "text" as const, text }],
    structuredContent,
  };
}

export function toToolError(error: unknown) {
  if (isAppError(error)) {
    const nextStep = NEXT_STEP_BY_CODE[error.code];
    const payload = {
      code: error.code,
      message: error.message,
      ...(nextStep ? { next_step: nextStep } : {}),
      ...(error.details ? { details: error.details } : {}),
    };

    return {
      isError: true as const,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(payload),
        },
      ],
    };
  }

  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({
          code: "INTERNAL_ERROR",
          message: "An unexpected error occurred.",
          next_step: "Please retry shortly.",
        }),
      },
    ],
  };
}
