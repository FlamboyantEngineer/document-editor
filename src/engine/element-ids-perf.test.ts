import { EditorState, type Plugin, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { longDocument } from '../../labs/src/stress/stress-documents.js';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile } from '../model/index.js';
import { createElementIds, withElementIds } from './element-ids.js';

// The element ids' timing budget, run alone with the other budgets (`npm run test:guard-budgets`),
// so no other test file competes for the processor while it is measured.

const KEYS = 50;

describe('element ids budget', () => {
  it('DOCE-EDITING-1.9 gives an Enter on a 300-page document its ids in under a millisecond', () => {
    const doc = withElementIds(readDocumentFile(longDocument(60), documentSchema).doc);
    const paragraphs: number[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name === 'paragraph' && node.content.size > 20) paragraphs.push(pos + 5);
      return !node.isTextblock;
    });
    const middle = paragraphs[paragraphs.length >> 1] ?? 0;
    const at = TextSelection.create(doc, middle);
    // The plugin's share: the same keys timed with it and without it, so ProseMirror's own split of a
    // document of thousands of blocks is not counted.
    const time = (plugins: Plugin[]) => {
      let state = EditorState.create({ doc, plugins, selection: at });
      const enter = () => {
        state = state.apply(state.tr.split(state.selection.from));
      };
      // Warmed up first, so the budget reads the steady cost of a key, not the first compilation.
      for (let key = 0; key < 20; key += 1) enter();
      const started = performance.now();
      for (let key = 0; key < KEYS; key += 1) enter();
      return (performance.now() - started) / KEYS;
    };
    const bare = time([]);
    const identified = time([createElementIds({ author: () => 'bea' })]);
    expect(identified - bare).toBeLessThan(1);
  });
});
