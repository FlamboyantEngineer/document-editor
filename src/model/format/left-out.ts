// What a writer leaves out of a stored document by its suggestions: written as if accepted, a
// suggested deletion goes; written as if rejected, a suggested insertion goes. A block suggested
// whole, such as a figure or the halves of a split paragraph, goes with its own block attribute;
// inline content with its insertion or deletion mark. Every writer applies this one rule.

import type { StoredMark, StoredNode } from './document-format.js';

/** A stored node a writer leaves out because it cannot write it, reported to the host. */
export interface LeftOutNode {
  /** The stored node's type, such as one a later format adds. */
  readonly type: string;
  /**
   * Why it is left out: the writer does not know its kind, or it is a picture whose file the
   * writer has no bytes for in a format a word processor draws (`image-unavailable`).
   */
  readonly reason: 'unknown' | 'image-unavailable';
}

/** How a writer writes a document's suggestions: as if accepted, or as if rejected. */
export type SuggestionsMode = 'accepted' | 'rejected';

// The suggestion kind and mark a writer leaves out in each mode.
const LEFT_OUT: Readonly<Record<SuggestionsMode, { kind: string; mark: string }>> = {
  accepted: { kind: 'deletion', mark: 'deletion' },
  rejected: { kind: 'insertion', mark: 'insertion' },
};

/** Whether a writer leaves a stored node out, as its suggestions are accepted or rejected. */
export function isLeftOut(node: StoredNode, suggestions: SuggestionsMode): boolean {
  const out = LEFT_OUT[suggestions];
  if (node.attrs?.suggestionKind === out.kind) return true;
  return (node.marks ?? []).some((mark) => mark.type === out.mark);
}

/** The nodes of stored content a writer keeps, as its suggestions are accepted or rejected. */
export function keptContent(
  content: readonly StoredNode[] | undefined,
  suggestions: SuggestionsMode,
): StoredNode[] {
  return (content ?? []).filter((node) => !isLeftOut(node, suggestions));
}

const isStoredMark = (value: unknown): value is StoredMark =>
  typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string';

/** The formats a writer shows after accepting or rejecting a suggested format change. */
export function writtenFormats(
  node: StoredNode,
  suggestions: SuggestionsMode,
): readonly StoredMark[] {
  const marks = node.marks ?? [];
  if (suggestions === 'accepted') return marks;
  const change = marks.find((mark) => mark.type === 'formatChange');
  if (!change) return marks;
  // Review and reference marks live on the node itself. Only run formats use the original marks.
  const before = change.attrs?.before;
  return Array.isArray(before) ? before.filter(isStoredMark) : [];
}
