// The text proofing reads: each prose block's text, with code, deleted suggestions and objects as
// spaces and inline atoms as their text, each character mapped to its offset in the block, and
// long texts cut into segments a proofer takes at once.

import type { Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import { getRegionKind, type RegionKind } from '../model/index.js';
import { visitChildChanges } from '../utils/changed-children.js';
import type { ChangedRange } from '../utils/changed-ranges.js';
import { isString } from '../utils/value-guards.js';

// Page headers and footers, which the template fills.
const UNPROOFED_REGIONS: ReadonlySet<RegionKind | null> = new Set(['header', 'footer']);
// Blocks whose text is code.
const UNPROOFED_BLOCKS = new Set(['code_block', 'linked_code_block', 'math_display']);
// Text in these marks is left out: code, and text a suggestion deletes.
const UNPROOFED_MARKS = new Set(['code', 'deletion']);

/** Whether a previous issue still covers the same proofed text in its block. */
export function proofingRangeMatches($from: ResolvedPos, to: number, text: string): boolean {
  const { parent: block, parentOffset: start } = $from;
  const end = start + to - $from.pos;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (UNPROOFED_BLOCKS.has(node.type.name) || UNPROOFED_REGIONS.has(getRegionKind(node)))
      return false;
  }
  return matchesText(block, { from: start, to: end }, text);
}

function matchesText(block: ProseMirrorNode, { from, to }: ChangedRange, text: string): boolean {
  if (!block.isTextblock || to > block.content.size || block.textBetween(from, to) !== text)
    return false;
  let checked = true;
  block.nodesBetween(from, to, (child) => {
    if (child.marks.some((mark) => UNPROOFED_MARKS.has(mark.type.name))) checked = false;
    return false;
  });
  return checked;
}

/** A block's text and the document position of each of its characters. */
export interface ProofedBlock {
  readonly text: string;
  readonly language: string | null;
  /** The position of the block's content. */
  readonly start: number;
  readonly node: ProseMirrorNode;
  /** Omitted for ordinary text, whose positions and provider offsets already agree. */
  readonly offsets?: readonly number[];
}

/** Only mark provider results that address the same text in the actual document. */
export function proofedRange(block: ProofedBlock, { from, to }: ChangedRange) {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    from >= to ||
    to > block.text.length
  )
    return null;
  const text = block.text.slice(from, to);
  if (block.offsets) {
    const first = block.offsets[from];
    const last = block.offsets[to - 1];
    if (first === undefined || last === undefined) return null;
    if (first === last && !block.node.nodeAt(first)?.isText) return null;
    from = first;
    to = last + 1;
    if (!matchesText(block.node, { from, to }, text)) return null;
  }
  return { from: block.start + from, to: block.start + to, text };
}

type BlockText = Omit<ProofedBlock, 'start'>;

/** Identifies a provider request by its text and effective language. */
export function proofingTextKey({
  text,
  language,
}: Pick<ProofedBlock, 'text' | 'language'>): string {
  return JSON.stringify([language, text]);
}

/** The block language overrides the document language. */
export function proofingLanguage(node: ProseMirrorNode, fallback: string | null): string | null {
  return isString(node.attrs.lang) ? node.attrs.lang : fallback;
}

// Each block's text, kept for as long as the block is, so a long document is read again only where
// it changed.
const blockTexts = new WeakMap<ProseMirrorNode, BlockText>();

function blockText(block: ProseMirrorNode): BlockText {
  const known = blockTexts.get(block);
  if (known) return known;
  const language = proofingLanguage(block, null);
  if (
    block.content.content.every(
      (child) => child.isText && !child.marks.some((mark) => UNPROOFED_MARKS.has(mark.type.name)),
    )
  ) {
    const read = { node: block, text: block.textContent, language };
    blockTexts.set(block, read);
    return read;
  }
  let text = '';
  const offsets: number[] = [];
  block.forEach((child, offset) => {
    const skipped = child.marks.some((mark) => UNPROOFED_MARKS.has(mark.type.name));
    if (child.isText && child.text) {
      text += skipped ? ' '.repeat(child.text.length) : child.text;
      for (let index = 0; index < child.text.length; index += 1) offsets.push(offset + index);
    } else {
      // An inline atom reads as its text (`leafText`), such as a value it shows; other nodes as a
      // space. Each character maps to the atom.
      const read = (!skipped && child.type.spec.leafText?.(child)) || ' ';
      text += read;
      for (let index = 0; index < read.length; index += 1) offsets.push(offset);
    }
  });
  const read = { node: block, text, language, offsets };
  blockTexts.set(block, read);
  return read;
}

/**
 * Each prose block of the document, in order: the pages' bodies and footnote areas, without their
 * headers and footers.
 */
export function proofedBlocks(
  doc: ProseMirrorNode,
  language: string | null = null,
): ProofedBlock[] {
  const blocks: ProofedBlock[] = [];
  doc.descendants((node, pos) => {
    if (UNPROOFED_BLOCKS.has(node.type.name) || UNPROOFED_REGIONS.has(getRegionKind(node)))
      return false;
    if (!node.isTextblock) return true;
    const block = blockText(node);
    if (block.text.trim()) {
      blocks.push({ ...block, language: block.language ?? language, start: pos + 1 });
    }
    return false;
  });
  return blocks;
}

/** What `countUnchecked` reads and keeps. */
interface UncheckedContext {
  readonly language: string | null;
  readonly checked: (key: string) => boolean;
  readonly memo: WeakMap<ProseMirrorNode, number>;
  readonly previous: ProseMirrorNode | null;
}

/** Count the document's unchecked blocks, reusing the totals for unchanged subtrees. */
export function countUnchecked(node: ProseMirrorNode, context: UncheckedContext): number {
  const known = context.memo.get(node);
  if (known !== undefined) return known;
  const count = uncheckedIn(node, context);
  context.memo.set(node, count);
  return count;
}

// A node's unchecked blocks, unless they are kept.
function uncheckedIn(node: ProseMirrorNode, context: UncheckedContext): number {
  if (UNPROOFED_BLOCKS.has(node.type.name) || UNPROOFED_REGIONS.has(getRegionKind(node))) return 0;
  if (node.isTextblock) {
    const { text, language } = blockText(node);
    const key = text.trim() && proofingTextKey({ text, language: language ?? context.language });
    return key && !context.checked(key) ? 1 : 0;
  }
  const previous = context.previous?.type === node.type ? context.previous : null;
  const before = previous && context.memo.get(previous);
  let count = before ?? 0;
  const inner = { ...context, previous: null };
  visitChildChanges(node, before === undefined ? null : previous, (child, replaced, sign) => {
    count += sign * countUnchecked(child, replaced ? { ...context, previous: replaced } : inner);
  });
  return count;
}

/** A piece of a text, and where it starts in it. */
export interface TextSegment {
  readonly text: string;
  readonly offset: number;
}

/**
 * A text cut into segments of at most `limit` characters, each ending after a sentence or, failing
 * one, a space, so a proofer never sees a word cut in two; a text within the limit is one segment.
 */
export function splitTextSegments(text: string, limit: number): TextSegment[] {
  limit = Math.max(1, Math.floor(limit) || 1);
  const segments: TextSegment[] = [];
  let offset = 0;
  while (text.length - offset > limit) {
    const window = text.slice(offset, offset + limit);
    const sentence = Math.max(
      window.lastIndexOf('. '),
      window.lastIndexOf('? '),
      window.lastIndexOf('! '),
    );
    const space = window.lastIndexOf(' ');
    const cut = sentence > 0 ? sentence + 2 : space > 0 ? space + 1 : limit;
    segments.push({ text: text.slice(offset, offset + cut), offset });
    offset += cut;
  }
  segments.push({ text: text.slice(offset), offset });
  return segments;
}
