import { ApiError } from '../lib/api';

export function useApiError() {
  const getErrorMessage = (error: unknown): string => {
    if (error instanceof ApiError) {
      switch (error.code) {
        case 'STRATEGY_NOT_FOUND':
          return 'Strategy not found';
        case 'RR_BELOW_MINIMUM':
          return 'Signal RR is below minimum threshold of 2.0';
        case 'INVALID_STATUS_TRANSITION':
          return 'This status change is not allowed';
        case 'SIGNAL_CANNOT_DELETE':
          return 'Signals cannot be deleted';
        case 'VALIDATION_ERROR':
          return 'Please check your input';
        default:
          return 'Something went wrong. Please try again.';
      }
    }

    return 'Something went wrong. Please try again.';
  };

  return { getErrorMessage };
}
