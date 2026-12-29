export enum ErrorCode {
  // Auth errors
  INVALID_CREDENTIALS = 'INVALID_CREDENTIALS',
  INVALID_REFRESH_TOKEN = 'INVALID_REFRESH_TOKEN',
  UNAUTHORIZED = 'UNAUTHORIZED',
  TOKEN_EXPIRED = 'TOKEN_EXPIRED',
  FORBIDDEN = 'FORBIDDEN',
  TOTP_REQUIRED = 'TOTP_REQUIRED',
  TOTP_INVALID = 'TOTP_INVALID',
  // Domain errors
  STRATEGY_NOT_FOUND = 'STRATEGY_NOT_FOUND',
  SIGNAL_NOT_FOUND = 'SIGNAL_NOT_FOUND',
  STRATEGY_VERSION_IMMUTABLE = 'STRATEGY_VERSION_IMMUTABLE',
  INVALID_STATUS_TRANSITION = 'INVALID_STATUS_TRANSITION',
  PROMOTION_BLOCKED = 'PROMOTION_BLOCKED',
  RISK_BLOCKED = 'RISK_BLOCKED',
  RR_BELOW_MINIMUM = 'RR_BELOW_MINIMUM',
  SIGNAL_EXPIRED = 'SIGNAL_EXPIRED',
  SIGNAL_ALREADY_CLOSED = 'SIGNAL_ALREADY_CLOSED',
  SIGNAL_CANNOT_DELETE = 'SIGNAL_CANNOT_DELETE',
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  DB_ERROR = 'DB_ERROR',
  REDIS_ERROR = 'REDIS_ERROR',
  QUANT_ENGINE_UNAVAILABLE = 'QUANT_ENGINE_UNAVAILABLE',
  NOT_FOUND = 'NOT_FOUND',
  CONFLICT = 'CONFLICT',
}

export class AppError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public statusCode: number,
    public context?: Record<string, unknown>
  ) {
    super(message);
    // Restore prototype chain
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = 'AppError';
  }

  static notFound(resource: string, id: string): AppError {
    return new AppError(
      ErrorCode.NOT_FOUND,
      `${resource} with ID ${id} not found`,
      404,
      { resource, id }
    );
  }

  static conflict(message: string): AppError {
    return new AppError(ErrorCode.CONFLICT, message, 409);
  }

  static rrBelowMinimum(provided: number, minimum: number): AppError {
    return new AppError(
      ErrorCode.RR_BELOW_MINIMUM,
      `Risk-to-reward ratio ${provided} is below the minimum allowed ratio of ${minimum}`,
      400,
      { provided, minimum }
    );
  }

  static invalidTransition(from: string, to: string): AppError {
    return new AppError(
      ErrorCode.INVALID_STATUS_TRANSITION,
      `Invalid state transition from ${from} to ${to}`,
      400,
      { from, to }
    );
  }
}
