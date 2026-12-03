// The paragraph breaks inside another writer's suggestion, read by the room's guard whatever the
// layout: a suggested break inside it is admitted, a join or split with no record riding along
// with one is not (DOCE-COLLAB-7.2, DOCE-SUGGESTIONS-1.4).
import type { Node } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { breakRecord, setBreak } from '../engine/suggested-breaks.js';
import { listSuggestions } from '../engine/suggestion-decisions.js';
import { readDocumentFile } from '../model/index.js';
import { keepsBreaks } from './guard-breaks.js';
import { checkDocumentChange } from './guard-content.js';

const SUGGESTER = { edit: false, suggest: true, comment: true, decide: false };
const LIN = { type: 'insertion', attrs: { id: 'c0000042', author: 'lin' } };

// Three paragraphs, each wholly inside lin's one pending insertion.
const before = readDocumentFile(
  {
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          ['a0000001', 'LL'],
          ['a0000002', 'MM'],
          ['a0000003', 'NN'],
        ].map(([id, text]) => ({
          type: 'paragraph',
          attrs: { id },
          content: [{ type: 'text', text, marks: [LIN] }],
        })),
      },
    ],
  },
  schema,
).doc;

const textAt = (doc: Node, value: string, nth = 0) => {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isText) {
      for (
        let at = node.text?.indexOf(value) ?? -1;
        at >= 0;
        at = node.text?.indexOf(value, at + 1) ?? -1
      )
        found.push(pos + at);
    }
  });
  return found[nth] ?? -1;
};

// Grace suggests a break inside "NN", then makes `change` with no record of its own.
function withBreak(change: (tr: Transaction) => void): Node {
  const tr = EditorState.create({ doc: before }).tr.split(textAt(before, 'NN') + 1);
  const parted = tr.doc.resolve(textAt(tr.doc, 'N', 1)).before();
  tr.setNodeAttribute(parted, 'id', 'b0000001');
  setBreak(tr, parted, breakRecord('insert', 's0000001', 'grace'));
  change(tr);
  return tr.doc;
}

const check = (after: Node) =>
  checkDocumentChange({ before, after, actor: 'grace', permissions: SUGGESTER });

// Whether lin's suggestion keeps its breaks, as the guard reads it on any layout.
const linKept = (after: Node) => {
  const [held] = listSuggestions(before);
  const [now] = listSuggestions(after);
  if (!held || !now) throw new Error('Missing lin’s suggestion.');
  return keepsBreaks(before, after)(held, now);
};

describe('DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.4 breaks inside another writer’s suggestion', () => {
  it('admits a suggested break alone', () => {
    const after = withBreak(() => undefined);
    expect(linKept(after)).toBe(true);
    expect(check(after)).toBe(true);
  });

  it('refuses a join with no record riding along with it', () => {
    const after = withBreak((tr) => tr.join(textAt(tr.doc, 'MM') - 1));
    expect(after.textBetween(0, after.content.size, '|')).toBe('LLMM|N|N');
    expect(linKept(after)).toBe(false);
    expect(check(after)).toBe(false);
  });

  it('refuses a split with no record riding along with it', () => {
    const after = withBreak((tr) => {
      tr.split(textAt(tr.doc, 'MM') + 1);
      tr.setNodeAttribute(tr.doc.resolve(textAt(tr.doc, 'M', 1)).before(), 'id', 'b0000002');
    });
    expect(after.textBetween(0, after.content.size, '|')).toBe('LL|M|M|N|N');
    expect(linKept(after)).toBe(false);
    expect(check(after)).toBe(false);
  });
});
