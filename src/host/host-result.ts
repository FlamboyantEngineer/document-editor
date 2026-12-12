// The one way the editor asks a host adapter (DOCE-HOST-1.29): a throw or a rejection reads as `unavailable`.
import type { HostError, HostResult } from './adapters.js';

/**
 * An asynchronous adapter call, written as a function so that `hostResult` makes it. Only
 * `hostResult` calls one; the `ui/host-calls` lint rule refuses an adapter call anywhere else.
 */
export type HostCall<T, E extends HostError = HostError> = () => Promise<HostResult<T, E>>;

/**
 * The answer of an optional adapter method the adapter lacks, for `hostResult(async () =>
 * (await adapter.method?.(…)) ?? UNAVAILABLE)`.
 */
export const UNAVAILABLE = { ok: false, error: { kind: 'unavailable' } } as const;

/**
 * Makes an adapter call and answers its result, or `unavailable` with the thrown error's message
 * when it throws or rejects. A method's own failure type (`E`, such as `DocumentSaveError`) is kept
 * beside the plain one a throw becomes.
 */
export async function hostResult<T, E extends HostError = HostError>(
  call: HostCall<T, E>,
): Promise<HostResult<T, E | HostError>> {
  try {
    return await call();
  } catch (error) {
    return {
      ok: false,
      error: { kind: 'unavailable', ...(error instanceof Error && { message: error.message }) },
    };
  }
}
