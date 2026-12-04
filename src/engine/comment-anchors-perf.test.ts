import type { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createCommentAnchors } from './comment-anchors.js';
import { anchorCommentRanges } from './comments.js';

// The index's timing budget, run alone with the other budgets (`npm run test:guard-budgets`), so
// no other test file competes for the processor while it is measured.

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

function positionOf(doc: Node, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  return found;
}

describe('comment anchor index budget', () => {
  it('DOCE-COMMENTS-1.8 keeps 50 keystrokes over 500 threads well inside one frame each', () => {
    const content = Array.from({ length: 300 }, (_, index) => paragraph(`Line ${index} text`));
    const doc = readDocumentFile(
      { formatVersion: 1, sections: [{ name: null, content }] },
      documentSchema,
    ).doc;
    const start = EditorState.create({ doc, plugins: [createCommentAnchors()] });
    const tr = start.tr;
    for (let index = 0; index < 500; index += 1) {
      const from = positionOf(doc, `Line ${index % 300} `);
      anchorCommentRanges(
        tr,
        { thread: `t${index}`, ranges: [{ from, to: from + 4 }] },
        { newId: () => index.toString(16).padStart(8, '0') },
      );
    }
    let typed = start.apply(tr);
    const at = positionOf(typed.doc, 'Line 150 ') + 2;
    const started = performance.now();
    for (let key = 0; key < 50; key += 1) typed = typed.apply(typed.tr.insertText('k', at + key));
    const elapsed = performance.now() - started;
    expect(elapsed / 50).toBeLessThan(16);
  });
});
