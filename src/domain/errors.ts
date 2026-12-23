import type { ErrorCode } from "@/domain/types";

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  ALLERGEN_BLOCKED: 422,
  DIET_BLOCKED: 422,
  RESTAURANT_CLOSED: 422,
  DIFFERENT_RESTAURANT: 409,
  CART_EMPTY: 400,
  CONFIRMATION_INVALID: 400,
  CONFIRMATION_EXPIRED: 410,
  CART_CHANGED: 409,
  LARGE_ORDER_NOT_ACKNOWLEDGED: 422,
  CANNOT_CANCEL: 409,
  NOT_FOUND: 404,
  UNAUTHORIZED: 401,
  VALIDATION_ERROR: 400,
  CONFLICT: 409,
  RATE_LIMITED: 429,
};

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly status: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.details = details;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function toPublicError(error: unknown): {
  status: number;
  body: {
    error: {
      code: ErrorCode | "INTERNAL_ERROR";
      message: string;
      details?: Record<string, unknown>;
    };
  };
} {
  if (isAppError(error)) {
    return {
      status: error.status,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
      },
    };
  }

  return {
    status: 500,
    body: {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred.",
      },
    },
  };
}
