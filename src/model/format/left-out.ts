// What a writer leaves out of a stored document by its suggestions: written as if accepted, a
// suggested deletion goes; written as if rejected, a suggested insertion goes. A block suggested
// whole, such as a figure, goes with its own block attribute; inline content with its insertion or
// deletion mark; a suggested paragraph break by its record on the block after it. Every writer
// applies this one rule.

import { isFields, isObject, isString } from '../../utils/value-guards.js';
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

/**
 * A code block's text as a writer writes it: the text its suggestions leave, as code takes them in
 * place (DOCE-SUGGESTIONS-1.16).
 */
export const writtenCode = (
  content: readonly StoredNode[] | undefined,
  suggestions: SuggestionsMode,
): string =>
  (content ?? [])
    .filter((node) => !isLeftOut(node, suggestions))
    .map((node) => (isString(node.text) ? node.text : ''))
    .join('');

// The text blocks a suggested paragraph break stands before (DOCE-SUGGESTIONS-1.4).
const BREAK_BLOCKS = new Set(['paragraph', 'heading']);

// A block's original formatting excludes identity and review attributes. As when deciding
// formatting in the editor, keep those on the same block while restoring the recorded shape.
const KEPT_ATTRIBUTES = new Set([
  'id',
  'author',
  'aiSession',
  'suggestionBreak',
  'suggestionKind',
  'suggestionId',
]);

function writtenBlock(node: StoredNode, suggestions: SuggestionsMode): StoredNode {
  const record = node.attrs?.suggestionFormat;
  if (
    suggestions !== 'rejected' ||
    !isFields(record) ||
    !isString(record.id) ||
    !isString(record.type)
  )
    return node;
  const kept = Object.entries(node.attrs ?? {}).filter(([key]) => KEPT_ATTRIBUTES.has(key));
  const original = isFields(record.attrs) ? record.attrs : {};
  return { ...node, type: record.type, attrs: { ...original, ...Object.fromEntries(kept) } };
}

// Whether a stored text block's suggested break before it goes in a mode: accepted, a break taken
// away; rejected, a break added. The block then joins the one before it.
function joinsBefore(node: StoredNode, suggestions: SuggestionsMode): boolean {
  const record: unknown = node.attrs?.suggestionBreak;
  const change = isFields(record) ? record.change : null;
  return change === (suggestions === 'accepted' ? 'delete' : 'insert');
}

/**
 * The nodes of stored content a writer keeps, as its suggestions are accepted or rejected: a text
 * block whose suggested break goes is written joined into the text block before it, which keeps
 * its type and attributes.
 */
export function keepAcceptedContent(
  content: readonly StoredNode[] | undefined,
  suggestions: SuggestionsMode,
): StoredNode[] {
  const kept: StoredNode[] = [];
  for (const source of content ?? []) {
    if (isLeftOut(source, suggestions)) continue;
    const node = writtenBlock(source, suggestions);
    const last = kept.at(-1);
    const joins =
      last &&
      BREAK_BLOCKS.has(last.type) &&
      BREAK_BLOCKS.has(node.type) &&
      joinsBefore(node, suggestions);
    if (last && joins)
      kept[kept.length - 1] = {
        ...last,
        content: [...(last.content ?? []), ...(node.content ?? [])],
      };
    else kept.push(node);
  }
  return kept;
}

const isStoredMark = (value: unknown): value is StoredMark =>
  isObject(value) && 'type' in value && typeof value.type === 'string';

const listOf = <V>(value: V): string[] | null =>
  Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : null;
const recorded = (change: StoredMark) =>
  Array.isArray(change.attrs?.before) ? change.attrs.before.filter(isStoredMark) : [];

const typesOf = (change: StoredMark) => listOf(change.attrs?.changed);

/** The formats a writer shows after accepting or rejecting a suggested format change. */
export function writtenFormats(
  node: StoredNode,
  suggestions: SuggestionsMode,
): readonly StoredMark[] {
  const marks = node.marks ?? [];
  if (suggestions === 'accepted') return marks;
  const changes = marks.filter((mark) => mark.type === 'formatChange');
  if (!changes.length) return marks;
  // A change that names no types, as stored before changes could stand together, records all.
  const whole = changes.find((change) => !typesOf(change));
  // Review and reference marks live on the node itself. Only run formats use the original marks.
  if (whole) return recorded(whole);
  // Each type takes what its oldest change recorded: the one over none of the others changing it.
  let formats = marks.filter((mark) => mark.type !== 'formatChange');
  const types = new Set(changes.flatMap((change) => typesOf(change) ?? []));
  for (const type of types) {
    const chain = changes.filter((change) => typesOf(change)?.includes(type));
    const ids = new Set(chain.map((change) => change.attrs?.id));
    const oldest = chain.find(
      (change) => !(listOf(change.attrs?.over) ?? []).some((id) => ids.has(id)),
    );
    if (!oldest) continue;
    formats = [
      ...formats.filter((mark) => mark.type !== type),
      ...recorded(oldest).filter((mark) => mark.type === type),
    ];
  }
  return formats;
}

/** The same reading for generated indexes as for the writer's visible blocks and runs. */
export function writtenContent(
  content: readonly StoredNode[],
  mode: SuggestionsMode,
): StoredNode[] {
  return keepAcceptedContent(content, mode).map((node) => {
    const shown = { ...node };
    if (node.content) shown.content = writtenContent(node.content, mode);
    if (node.marks) {
      shown.marks = writtenFormats(node, mode).filter(
        (mark) =>
          mark.type !== 'insertion' && mark.type !== 'deletion' && mark.type !== 'formatChange',
      );
    }
    return shown;
  });
}
