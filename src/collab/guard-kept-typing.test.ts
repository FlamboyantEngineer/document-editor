// Text a suggester types inside their own insertion while another writer rejects it, through a
// guarded room: the suggester's editor marks the text again as their pending insertion, which the
// room admits, under an id no other writer holds (DOCE-SUGGESTIONS-2.11, DOCE-COLLAB-4.13).
import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { listSuggestions, rejectSuggestion } from '../engine/suggestion-decisions.js';

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };
// A writer who suggests, though they may edit.
const SUGGESTING: WriterRights = { ...EDITOR, decide: false, suggesting: true };

// The writers of every insertion mark of each suggestion id in a document.
function insertionAuthors(doc: Node): Map<string, Set<string>> {
  const authors = new Map<string, Set<string>>();
  doc.descendants((node) => {
    for (const mark of node.marks) {
      if (mark.type.name !== 'insertion') continue;
      const id = String(mark.attrs.dataId ?? '');
      authors.set(id, (authors.get(id) ?? new Set()).add(String(mark.attrs.dataAuthor ?? '')));
    }
    return true;
  });
  return authors;
}

describe('typing inside an insertion another writer rejects, in a guarded room', () => {
  it('DOCE-SUGGESTIONS-2.11 DOCE-COLLAB-4.13 keeps a suggester’s text as their pending insertion and them connected', () => {
    const { writers, sync, refused, room } = guardedWriters(
      [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [
            { type: 'text', text: 'The system shall report each fault within one second.' },
          ],
        },
      ],
      { ada: EDITOR, grace: SUGGESTING },
    );
    const { ada, grace } = writers;
    sync();
    grace.select(textAt(grace.state.doc, 'within'));
    grace.type('promptly ');
    sync();
    const id = listSuggestions(ada.state.doc)[0]?.id ?? '';
    // At the same moment, Grace types inside her insertion and Ada rejects it.
    grace.select(textAt(grace.state.doc, 'promptly') + 'prompt'.length);
    grace.type('LY ');
    ada.run(rejectSuggestion(id));
    sync();
    const shared = room();
    if (!shared) throw new Error('The room is empty.');
    expect(refused).toEqual([]);
    expect(shared.textBetween(0, shared.content.size)).toBe(
      'The system shall report each fault LY within one second.',
    );
    expect(listSuggestions(shared).map(({ author, inserted }) => ({ author, inserted }))).toEqual([
      { author: 'grace', inserted: 'LY ' },
    ]);
    for (const [, authors] of insertionAuthors(shared)) expect([...authors]).toEqual(['grace']);
    expect(ada.state.doc.eq(shared)).toBe(true);
    expect(grace.state.doc.eq(shared)).toBe(true);
  });
});
