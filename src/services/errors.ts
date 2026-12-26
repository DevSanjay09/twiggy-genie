export type ServiceErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "RESTAURANT_CLOSED"
  | "POLICY_BLOCKED"
  | "CART_EMPTY"
  | "CART_RESTAURANT_CONFLICT"
  | "MAX_TOTAL_EXCEEDED"
  | "CONFIRMATION_NOT_FOUND"
  | "CONFIRMATION_EXPIRED"
  | "CONFIRMATION_ALREADY_USED"
  | "CONFIRMATION_STALE"
  | "ACK_REQUIRED"
  | "ORDER_NOT_CANCELLABLE";

export class ServiceError extends Error {
  readonly code: ServiceErrorCode;
  readonly status: number;
  readonly nextStep: string;
  readonly details?: Record<string, unknown>;

  constructor(params: {
    code: ServiceErrorCode;
    message: string;
    status: number;
    nextStep: string;
    details?: Record<string, unknown>;
  }) {
    super(params.message);
    this.name = "ServiceError";
    this.code = params.code;
    this.status = params.status;
    this.nextStep = params.nextStep;
    this.details = params.details;
  }

  toToolPayload() {
    return {
      code: this.code,
      message: this.message,
      next_step: this.nextStep,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

export function isServiceError(err: unknown): err is ServiceError {
  return err instanceof ServiceError;
}
