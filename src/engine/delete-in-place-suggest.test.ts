// A deletion across homes of running text made by a writer who suggests (DOCE-EDITING-2.10,
// DOCE-SUGGESTIONS-1.1).

import type { Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import tableSimple from '../../test/fixtures/documents/table-simple.json' with { type: 'json' };
import { expectPresent } from '../../test/narrowing.js';
import { type DocumentFile, readDocumentFile, type StoredNode } from '../model/index.js';
import { createDocumentEditing, documentKeys } from './document-editing.js';
import { insertTable } from './tables.js';
import { writerChange } from './writer-change.js';

const keys = documentKeys(documentSchema);
const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const table = (tableSimple as unknown as DocumentFile).sections[0]?.content.slice(1) ?? [];
const DOC = readDocumentFile(
  {
    formatVersion: 1,
    sections: [
      { name: null, content: [paragraph('Before the table'), ...table, paragraph('After')] },
    ],
  },
  documentSchema,
).doc;

function positionOf(doc: Node, text: string, end = false): number {
  let found = -1;
  doc.descendants((node, pos) => {
    const at = node.isText ? (node.text ?? '').indexOf(text) : -1;
    if (found < 0 && at >= 0) found = pos + at + (end ? text.length : 0);
    return found < 0;
  });
  return found;
}

const tablesOf = (doc: Node): number => {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.spec['tableRole'] === 'table') count += 1;
  });
  return count;
};

// A writer's editor state, each change made as their editor makes it.
function writer(suggesting: boolean) {
  let state = EditorState.create({
    doc: DOC,
    plugins: createDocumentEditing(documentSchema, { author: () => 'grace' }),
  });
  const dispatch = (tr: Transaction) => {
    state = state.apply(writerChange(tr, state, { suggesting, author: 'grace', decides: false }));
  };
  return {
    get state() {
      return state;
    },
    select(from: number, to = from) {
      state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
    },
    run: (command: Command) => expect(command(state, dispatch)).toBe(true),
  };
}

describe('a deletion across homes made by a writer who suggests (DOCE-EDITING-2.10)', () => {
  it('DOCE-EDITING-2.10 DOCE-SUGGESTIONS-1.1 strikes the text of the writer’s own pending table rather than taking it back whole', () => {
    const grace = writer(true);
    const tables = tablesOf(DOC);
    grace.select(positionOf(grace.state.doc, 'Before', true));
    grace.run(insertTable({ rows: 2, columns: 2 }));
    expect(tablesOf(grace.state.doc)).toBe(tables + 1);
    // From inside the caption of the fixture's table back into the first paragraph, over her own
    // pending table, which stands between them.
    const doc = grace.state.doc;
    grace.select(positionOf(doc, 'Be', true), positionOf(doc, 'rainfall'));
    grace.run(expectPresent(keys['Backspace']));
    expect(tablesOf(grace.state.doc)).toBe(tables + 1);
    expect(grace.state.doc.textBetween(0, grace.state.doc.content.size, ' ')).toContain(
      'Before the table',
    );
  });
});
