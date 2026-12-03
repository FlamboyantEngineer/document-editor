// A footnote a writer who may edit adds in a table another writer suggested, in a guarded room:
// its marker is part of the suggested table, so taking the table back, or rejecting it, takes the
// footnote's entry with it (DOCE-COLLAB-6.6, DOCE-SUGGESTIONS-1.15).
import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { insertFootnote } from '../engine/footnotes.js';
import { listSuggestions, rejectSuggestion } from '../engine/suggestion-decisions.js';
import { insertTable } from '../engine/tables.js';

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};

const READER: WriterRights = { edit: false, suggest: false, comment: true, decide: true };

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

// The names of the footnote parts a document holds.
function footnoteParts(doc: Node | null | undefined): string[] {
  const parts: string[] = [];
  doc?.descendants((node) => {
    if (node.type.name.startsWith('footnote_')) parts.push(node.type.name);
    return true;
  });
  return parts;
}

// Grace suggests a table, and Ada adds a footnote in its first cell as it is.
function noted() {
  const opened = guardedWriters([paragraph('Before'), paragraph('After')], {
    ada: EDITOR,
    grace: SUGGESTER,
    kim: READER,
  });
  const { ada, grace } = opened.writers;
  opened.sync();
  grace.select(textAt(grace.state.doc, 'Before') + 'Before'.length);
  grace.run(insertTable({ rows: 1, columns: 1 }));
  opened.sync();
  let cell = -1;
  ada.state.doc.descendants((node, pos) => {
    if (cell < 0 && ['table_cell', 'table_header'].includes(node.type.name)) cell = pos + 2;
    return cell < 0;
  });
  ada.select(cell);
  ada.run(insertFootnote());
  opened.sync();
  expect(opened.refused).toEqual([]);
  expect(footnoteParts(opened.room())).toEqual(['footnote_reference', 'footnote_entry']);
  return opened;
}

describe('a footnote in another writer’s suggested table, in a guarded room', () => {
  it('DOCE-COLLAB-6.6 DOCE-SUGGESTIONS-1.15 admits the table’s writer taking it back, the footnote with it', () => {
    const { writers, sync, refused, room } = noted();
    const { grace } = writers;
    const [table] = listSuggestions(grace.state.doc);
    grace.run(rejectSuggestion(table?.id ?? ''));
    sync();
    expect(refused).toEqual([]);
    expect(footnoteParts(room())).toEqual([]);
    expect(room()?.textContent).toBe('BeforeAfter');
  });

  it('DOCE-COLLAB-6.6 DOCE-SUGGESTIONS-2.2 admits a reader’s rejecting the table, the footnote with it', () => {
    const { writers, sync, refused, room } = noted();
    const { kim } = writers;
    const [table] = listSuggestions(kim.state.doc);
    kim.run(rejectSuggestion(table?.id ?? ''));
    sync();
    expect(refused).toEqual([]);
    expect(footnoteParts(room())).toEqual([]);
  });
});
