export interface ApiResponse<T> {
  success: boolean;
  data: T;
  error?: string;
  message?: string;
  requestId?: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface ApiError {
  code: string;
  message: string;
  statusCode: number;
  context?: Record<string, unknown>;
}
