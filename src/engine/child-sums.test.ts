import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { type ChildCounts, previousVersion, sumChildren } from './child-sums.js';
import { getDocumentStatistics } from './document-statistics.js';

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: value ? [{ type: 'text', text: value }] : [],
});

const stateOf = (texts: readonly string[]) =>
  EditorState.create({
    doc: readDocumentFile(
      { formatVersion: 1, sections: [{ name: null, content: texts.map(paragraph) }] },
      documentSchema,
    ).doc,
  });

// The words of a document counted afresh, block by block.
const freshWords = (doc: ProseMirrorNode) =>
  doc.textContent.length === 0
    ? 0
    : getDocumentStatistics(stateOf([doc.textBetween(0, doc.content.size, ' ', ' ')])).words;

// The letters of a node's text, summed over its children against the version before.
function letters(
  node: ProseMirrorNode,
  previous: ProseMirrorNode | null,
  kept: ChildCounts,
): number {
  if (node.isTextblock) return node.textContent.length;
  return sumChildren(node, previous, {
    kept,
    count: (child, replaced) => letters(child, replaced, kept),
  });
}

describe('sums over children', () => {
  it('DOCE-EDITOR-5.2 gives the same sum whichever version it compares with, through typing, splitting and deleting', () => {
    const kept: ChildCounts = new WeakMap();
    const recent: ProseMirrorNode[] = [];
    let state = stateOf(['One two', 'three four five', 'six', 'seven eight']);
    const other = stateOf(['Another document', 'with its own blocks']);
    const steps: ((current: EditorState) => EditorState)[] = [
      (current) => current.apply(current.tr.insertText('x', 3)),
      (current) => current.apply(current.tr.split(12)),
      (current) => current.apply(current.tr.delete(2, 20)),
      (current) => current.apply(current.tr.insertText(' nine ten', current.doc.content.size - 3)),
      (current) =>
        current.apply(current.tr.setSelection(TextSelection.atEnd(current.doc)).insertText('!')),
    ];
    for (const step of steps) {
      state = step(state);
      // Another document between, as a paged projection counted in turn.
      letters(other.doc, previousVersion(recent, other.doc), kept);
      const sum = letters(state.doc, previousVersion(recent, state.doc), kept);
      expect(sum).toBe(letters(state.doc, null, new WeakMap()));
      expect(sum).toBe(state.doc.textContent.length);
    }
  });

  it('DOCE-EDITOR-5.2 counts the words of each version as a fresh count does', () => {
    let state = stateOf(['One two', 'three four five', 'six']);
    for (const typed of [' more', 'x', ' and then some']) {
      state = state.apply(state.tr.insertText(typed, 4));
      expect(getDocumentStatistics(state).words).toBe(freshWords(state.doc));
    }
  });
});
