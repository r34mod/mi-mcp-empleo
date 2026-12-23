export type ErrorCode =
  | "validation_error"
  | "not_found"
  | "invalid_source"
  | "http_error"
  | "rate_limited"
  | "adapter_error"
  | "index_unavailable";

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("validation_error", message, details);
    this.name = "ValidationError";
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("not_found", message, details);
    this.name = "NotFoundError";
  }
}

export class AdapterError extends AppError {
  constructor(
    code: Extract<ErrorCode, "invalid_source" | "http_error" | "rate_limited" | "adapter_error">,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(code, message, details);
    this.name = "AdapterError";
  }
}
