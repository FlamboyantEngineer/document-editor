// What inline completion keeps in an editor's state, and how a transaction's meta changes it.

import type { CompletionAvailability } from '../host/index.js';
import { isFields } from '../utils/value-guards.js';
import type { InlineCompletion } from './inline-completion.js';

/** What inline completion holds in an editor's state. */
export interface CompletionState {
  readonly enabled: boolean;
  readonly availability: CompletionAvailability;
  /** The caret position the provider is asked for, while it is. */
  readonly asking: number | null;
  readonly offer: InlineCompletion | null;
  // How many edits and caret moves of the writer's own the state has taken: the view sees states,
  // not the transactions between them, and asks after the writer's own typing only.
  readonly own: number;
}

/** What a transaction tells inline completion: an offer, its end, a question, or a setting. */
export type CompletionMeta =
  | { readonly offer: InlineCompletion }
  | { readonly clear: true }
  | { readonly asking: number }
  | { readonly enabled: boolean }
  | { readonly availability: CompletionAvailability };

const META_FIELDS = ['offer', 'clear', 'asking', 'enabled', 'availability'];

/** Whether a transaction's meta is one inline completion reads. */
export const isCompletionMeta = (value: unknown): value is CompletionMeta =>
  isFields(value) && META_FIELDS.some((field) => field in value);

/** The completion state a transaction's meta leaves. */
export function withMeta(value: CompletionState, meta: CompletionMeta): CompletionState {
  if ('offer' in meta) return { ...value, asking: null, offer: meta.offer };
  if ('clear' in meta) return { ...value, asking: null, offer: null };
  if ('asking' in meta) return { ...value, asking: meta.asking, offer: null };
  // A provider that cannot be asked any more takes its question and its offer with it.
  if ('availability' in meta) {
    const next = { ...value, availability: meta.availability };
    return meta.availability.available ? next : { ...next, asking: null, offer: null };
  }
  return meta.enabled
    ? { ...value, enabled: true }
    : { ...value, enabled: false, asking: null, offer: null };
}
