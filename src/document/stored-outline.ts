// A stored document's outline without the editor's view: its headings, numbered as the template
// numbers them, each with the top-level elements its span holds, so a server scopes a review or a
// comparison to a heading on the stored file alone.

import type { Node as ProseMirrorNode, Schema } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { documentOutline, findHeadingSectionSpan } from '../engine/outline.js';
import {
  type DocumentFile,
  listDocumentRegions,
  readDocumentFile,
  type TemplateFile,
} from '../model/index.js';
import { isString } from '../utils/value-guards.js';

/** How `storedOutline` reads a stored document. */
export interface StoredOutlineOptions {
  readonly schema: Schema;
  /** The resolved template, to number the headings; without one, each number is empty. */
  readonly template?: TemplateFile | undefined;
}

/** A heading of a stored document's outline. */
export interface StoredOutlineEntry {
  readonly elementId: string | null;
  readonly level: number;
  readonly text: string;
  readonly number: string;
  /** The ids of the top-level elements the heading's span holds, the heading first. */
  readonly span: readonly string[];
}

// The spans begin in document order. Advance the first possible block once and visit only the
// ids in each result, including a containing script block when a heading is part of its output.
function spanReader(doc: ProseMirrorNode) {
  const blocks: { from: number; to: number; id: string }[] = [];
  for (const { node, pos } of listDocumentRegions(doc, new Set(['content']))) {
    node.forEach((block, offset) => {
      const id: unknown = block.attrs.dataId;
      const from = pos + 1 + offset;
      if (isString(id) && id) blocks.push({ from, to: from + block.nodeSize, id });
    });
  }
  let start = 0;
  return (from: number, to: number): string[] => {
    while (start < blocks.length && (blocks[start]?.to ?? 0) <= from) start++;
    const ids: string[] = [];
    for (let i = start; i < blocks.length; i++) {
      const block = blocks[i];
      if (!block || block.from >= to) break;
      ids.push(block.id);
    }
    return ids;
  };
}

/**
 * A stored document's headings in reading order, as the editor's outline lists them
 * (`documentOutline`), each with the top-level elements of the span it heads
 * (`findHeadingSectionSpan`).
 */
export function storedOutline(
  file: DocumentFile,
  { schema, template }: StoredOutlineOptions,
): StoredOutlineEntry[] {
  const { doc } = readDocumentFile(file, schema, { unknown: 'keep' });
  const headings = documentOutline(EditorState.create({ doc }), template);
  if (!headings.length) return [];
  const readSpan = spanReader(doc);
  return headings.map(({ elementId, level, text, number, pos }) => {
    const span = findHeadingSectionSpan(doc, pos - 1);
    return { elementId, level, text, number, span: span ? readSpan(span.from, span.to) : [] };
  });
}
