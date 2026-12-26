import { toggleMark } from 'prosemirror-commands';
import { type Command, EditorState, NodeSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance } from '../../test/narrowing.js';
import { documentWithRegions } from '../../test/pages-fixtures.js';
import { listDocumentRegions } from '../model/index.js';
import { isActive } from './active.js';
import { getSelectedText } from './comments.js';
import { getDocumentStatistics } from './document-statistics.js';
import { createEditLock } from './edit-lock.js';
import { insertFootnote } from './footnotes.js';
import { insertCharacter, insertMath, setLink } from './object-commands.js';
import { createSectionTextSelection } from './section-text-selection.js';
import { acceptAllSuggestions, rejectAllSuggestions } from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';

function selected(reverse = false) {
  const start = EditorState.create({
    doc: documentWithRegions('keep alpha', 'center', 'omega safe'),
  });
  const [area] = listDocumentRegions(start.doc, new Set(['footnotes']));
  const [body] = listDocumentRegions(start.doc, new Set(['content']));
  if (!area || !body) throw new Error('Missing body or notes');
  const note = { footnoteId: 'note0001' };
  const doc = start.tr
    .insert(
      area.pos + 1,
      documentSchema.node('footnote_entry', note, documentSchema.text('Page note')),
    )
    .insert(body.pos + 2, documentSchema.node('footnote_reference', note)).doc;
  const ranges = listDocumentRegions(doc, new Set(['content']));
  const first = ranges[0];
  const last = ranges.at(-1);
  if (!first || !last) throw new Error('Missing body');
  const from = doc.resolve(first.pos + 3 + 'keep '.length);
  const to = doc.resolve(last.pos + 2 + 'omega'.length);
  const selection = createSectionTextSelection(reverse ? to : from, reverse ? from : to);
  if (!selection) throw new Error('Missing section selection');
  return EditorState.create({ doc, selection });
}

const bodies = (state: EditorState) =>
  listDocumentRegions(state.doc, new Set(['content'])).map(({ node }) => node.firstChild);
const chrome = (state: EditorState) =>
  listDocumentRegions(state.doc, new Set(['header', 'footer', 'footnotes'])).map(
    ({ node }) => node,
  );
const textMarks = (state: EditorState, name: string) =>
  bodies(state).flatMap(
    (block) =>
      block?.content.content
        .filter((node) => node.marks.some((mark) => mark.type.name === name))
        .map((node) => node.textContent) ?? [],
  );
function run(state: EditorState, command: Command) {
  let next = state;
  expect(
    command(state, (tr) => {
      next = state.apply(tr);
    }),
  ).toBe(true);
  return next;
}

describe('DOCE-EDITING-2.6 manual cross-section selection', () => {
  it.each([false, true])(
    'DOCE-EDITOR-5.2 formats exactly the selected text and reads its status in direction %s',
    (reverse) => {
      const start = selected(reverse);
      const strong = documentSchema.marks.strong;
      if (!strong) throw new Error('Missing strong');
      const state = run(run(start, toggleMark(strong)), setLink('https://example.org/'));
      for (const name of ['strong', 'link']) {
        expect(textMarks(state, name)).toEqual(['alpha', 'center', 'omega']);
        expect(isActive(state, name)).toBe(true);
      }
      expect(getDocumentStatistics(state).selectedWords).toBe(3);
      expect(getSelectedText(state)).toBe('alpha center omega');
      expect(chrome(state)).toEqual(chrome(start));
    },
  );

  it('only suggests formatting of the selected passages', () => {
    const start = selected();
    const strong = documentSchema.marks.strong;
    if (!strong) throw new Error('Missing strong');
    let next = start;
    let id = 0;
    toggleMark(strong)(start, (tr) => {
      const suggestion = suggestTransaction(tr, start, {
        author: 'Writer',
        newId: () => String(++id),
      });
      if (!suggestion) throw new Error('Refused suggestion');
      next = start.apply(suggestion);
    });
    expect(textMarks(next, 'format_change')).toEqual(['alpha', 'center', 'omega']);
    expect(chrome(next)).toEqual(chrome(start));
  });

  it('accepts and rejects a suggested replacement without touching the unselected text or chrome', () => {
    const start = selected();
    let state = start;
    let id = 0;
    insertCharacter('X')(start, (tr) => {
      const suggestion = suggestTransaction(tr, start, {
        author: 'Writer',
        newId: () => String(++id),
      });
      if (!suggestion) throw new Error('Refused replacement suggestion');
      state = start.apply(suggestion);
    });
    const accepted = run(state, acceptAllSuggestions);
    expect(bodies(accepted).map((block) => block?.textContent)).toEqual(['keep X', '', ' safe']);
    expect(chrome(accepted)).toEqual(chrome(start));
    expect(run(state, rejectAllSuggestions).doc.eq(start.doc)).toBe(true);
  });

  it('replaces only selected passages and selects newly inserted math', () => {
    const start = selected(true);
    const state = run(start, insertMath('x^2'));
    expect(bodies(state).map((block) => block?.textContent)).toEqual(['keep x^2', '', ' safe']);
    expect(expectInstance(state.selection, NodeSelection).node.type.name).toBe('math_inline');
    expect(chrome(state)).toEqual(chrome(start));
  });

  it('places a new footnote beside the retained prefix and preserves an earlier note', () => {
    const start = selected(true);
    const state = run(start, insertFootnote({ newId: () => 'note0002' }));
    expect(bodies(state).map((block) => block?.textContent)).toEqual(['keep ', '', ' safe']);
    const first = bodies(state)[0];
    expect(first?.firstChild?.attrs.footnoteId).toBe('note0001');
    expect(first?.lastChild?.attrs.footnoteId).toBe('note0002');
    const entries = listDocumentRegions(state.doc, new Set(['footnotes']))[0]?.node;
    expect(
      entries?.content.content.map((entry) => ({ ...entry.attrs, text: entry.textContent })),
    ).toMatchObject([
      { footnoteId: 'note0001', text: 'Page note' },
      { footnoteId: 'note0002', text: '' },
    ]);
    expect(state.selection.$from.parent.attrs.footnoteId).toBe('note0002');
  });

  it('honors a lock in a selected passage and permits replacement across skipped locked chrome', () => {
    const start = selected();
    const [body] = listDocumentRegions(start.doc, new Set(['content']));
    if (!body) throw new Error('Missing body');
    const locked = start.reconfigure({
      plugins: [createEditLock({ isLocked: (_doc, pos) => pos === body.pos + 8 })],
    });
    expect(run(locked, insertCharacter('Z')).doc).toBe(start.doc);
    const [footer] = listDocumentRegions(start.doc, new Set(['footer']));
    if (!footer) throw new Error('Missing footer');
    const allowed = start.reconfigure({
      plugins: [createEditLock({ isLocked: (_doc, pos) => pos === footer.pos + 3 })],
    });
    const state = run(allowed, insertCharacter('Z'));
    expect(bodies(state).map((block) => block?.textContent)).toEqual(['keep Z', '', ' safe']);
    expect(chrome(state)).toEqual(chrome(start));
  });
});
