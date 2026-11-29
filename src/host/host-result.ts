// Host adapters may reject before returning their structured result.
import type { HostResult } from './adapters.js';

export async function hostResult<T>(
  operation: () => Promise<HostResult<T>>,
): Promise<HostResult<T>> {
  try {
    return await operation();
  } catch (error) {
    return {
      ok: false,
      error: { kind: 'unavailable', ...(error instanceof Error && { message: error.message }) },
    };
  }
}
