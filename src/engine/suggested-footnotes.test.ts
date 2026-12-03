import { joinBackward, splitBlock } from 'prosemirror-commands';
import type { Command, EditorState } from 'prosemirror-state';
import type { DecorationSet } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import {
  caretAt,
  footnoteParts,
  footnoteState,
  note,
  paragraph,
  runCommand,
  text,
  textPos,
} from '../../test/footnote-fixtures.js';
import { insertFootnote } from './footnotes.js';
import { createSuggestedFootnoteEntries } from './suggested-footnote-entries.js';
import { acceptAllSuggestions, rejectAllSuggestions } from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';

// Runs a command in suggest mode, its change rewritten as a suggestion by a writer.
function suggest(state: EditorState, command: Command): EditorState {
  let next = state;
  command(state, (tr) => {
    const rewritten = suggestTransaction(tr, state, { author: 'writer', newId: () => 's0000001' });
    if (!rewritten) throw new Error('The change was not suggested.');
    next = state.apply(rewritten);
  });
  return next;
}

const markerMarks = (state: EditorState) => {
  const names: string[] = [];
  state.doc.descendants((node) => {
    if (node.type.name === 'footnote_reference') names.push(...node.marks.map((m) => m.type.name));
    return true;
  });
  return names;
};

describe('a footnote suggested', () => {
  const suggested = () => {
    let state = footnoteState([paragraph(text('Before after.'), note('n1', 'Old'))]);
    state = caretAt(state, 'after', -1);
    return suggest(state, insertFootnote({ newId: () => 'n0' }));
  };

  it('DOCE-SUGGESTIONS-1.5 DOCE-FOOTNOTES-1.1 suggests the marker, its entry following it, with the caret in the entry', () => {
    const state = suggested();
    expect(markerMarks(state)).toEqual(['insertion']);
    expect(footnoteParts(state)).toEqual(['marker:n0', 'marker:n1', 'entry:n0:', 'entry:n1:Old']);
    expect(footnoteParts(state, 'number')).toEqual([
      'marker:1',
      'marker:2',
      'entry:1:',
      'entry:2:Old',
    ]);
    expect(state.selection.$from.parent.attrs.footnoteId).toBe('n0');
  });

  it('DOCE-SUGGESTIONS-1.5 DOCE-FOOTNOTES-1.3 keeps the footnote when accepted and removes its entry when rejected', () => {
    const accepted = runCommand(suggested(), acceptAllSuggestions);
    expect(markerMarks(accepted)).not.toContain('insertion');
    expect(footnoteParts(accepted)).toEqual([
      'marker:n0',
      'marker:n1',
      'entry:n0:',
      'entry:n1:Old',
    ]);
    const rejected = runCommand(suggested(), rejectAllSuggestions);
    expect(footnoteParts(rejected)).toEqual(['marker:n1', 'entry:n1:Old']);
    expect(footnoteParts(rejected, 'number')).toEqual(['marker:1', 'entry:1:Old']);
  });

  // Deletes a footnote's marker.
  const deleteMarker =
    (id: string): Command =>
    (state, dispatch) => {
      let pos = -1;
      state.doc.descendants((node, at) => {
        if (node.type.name === 'footnote_reference' && node.attrs.footnoteId === id) pos = at;
        return pos < 0;
      });
      dispatch?.(state.tr.delete(pos, pos + 1));
      return true;
    };

  it("DOCE-SUGGESTIONS-1.3 DOCE-FOOTNOTES-1.8 takes back the writer's own marker, but suggests deleting it once its entry holds another writer's text", () => {
    const taken = suggest(suggested(), deleteMarker('n0'));
    expect(footnoteParts(taken)).toEqual(['marker:n1', 'entry:n1:Old']);
    const typed = runCommand(suggested(), (state, dispatch) => {
      dispatch?.(state.tr.insertText('Settled'));
      return true;
    });
    const kept = suggest(typed, deleteMarker('n0'));
    expect(markerMarks(kept)).toEqual(['insertion', 'deletion']);
    expect(footnoteParts(kept)).toEqual([
      'marker:n0',
      'marker:n1',
      'entry:n0:Settled',
      'entry:n1:Old',
    ]);
  });
});

const withEntries = (state: EditorState) =>
  state.reconfigure({ plugins: [...state.plugins, createSuggestedFootnoteEntries()] });

// Each entry the view marks, as its footnote's id and the change its marker's suggestion makes.
const marked = (state: EditorState) => {
  const plugin = state.plugins.at(-1);
  const set = plugin?.getState(state) as DecorationSet | undefined;
  return (set?.find() ?? []).map((decoration) => {
    const node = state.doc.nodeAt(decoration.from);
    const change = (decoration.spec as { footnoteSuggestion?: string }).footnoteSuggestion;
    return `${String(node?.attrs.footnoteId)}:${change ?? ''}`;
  });
};

describe('the entry of a suggested marker', () => {
  const deleteMarker: Command = (state, dispatch) => {
    const pos = textPos(state, ' and', 0) - 1;
    dispatch?.(state.tr.delete(pos, pos + 1));
    return true;
  };

  const start = () =>
    withEntries(footnoteState([paragraph(text('One'), note('n1', 'First'), text(' and two.'))]));

  it('DOCE-FOOTNOTES-1.8 marks the entry of a marker suggested for deletion, until it is decided', () => {
    const state = suggest(start(), deleteMarker);
    expect(markerMarks(state)).toEqual(['deletion']);
    expect(marked(state)).toEqual(['n1:deletion']);
    const typed = runCommand(caretAt(state, 'First', 5), (each, dispatch) => {
      dispatch?.(each.tr.insertText('!'));
      return true;
    });
    expect(marked(typed)).toEqual(['n1:deletion']);
    expect(marked(runCommand(state, rejectAllSuggestions))).toEqual([]);
    expect(marked(runCommand(state, acceptAllSuggestions))).toEqual([]);
  });

  it('DOCE-FOOTNOTES-1.8 marks the entry of a suggested footnote as inserted', () => {
    const state = suggest(caretAt(start(), 'two', 3), insertFootnote({ newId: () => 'n0' }));
    expect(marked(state)).toEqual(['n0:insertion']);
    expect(marked(start())).toEqual([]);
  });
});

describe('a footnote in a suggested split or join', () => {
  let ids = 0;
  const suggestAs = (state: EditorState, command: Command): EditorState => {
    let next = state;
    command(state, (tr) => {
      const rewritten = suggestTransaction(tr, state, {
        author: 'writer',
        newId: () => `s${String((ids += 1)).padStart(7, '0')}`,
      });
      if (!rewritten) throw new Error('The change was not suggested.');
      next = state.apply(rewritten);
    });
    return next;
  };
  const noted = () =>
    withEntries(
      footnoteState([
        paragraph(
          text('A note follows this sentence'),
          note('n1', 'Source'),
          text(' and goes on.'),
        ),
        paragraph(text('Second paragraph.')),
      ]),
    );

  it('DOCE-FOOTNOTES-1.3 DOCE-SUGGESTIONS-1.4 lists the note once while a split is pending, its id kept whichever way it goes', () => {
    const split = suggestAs(caretAt(noted(), ' goes'), splitBlock);
    expect(footnoteParts(split)).toEqual(['marker:n1', 'entry:n1:Source']);
    expect(footnoteParts(split, 'number')).toEqual(['marker:1', 'entry:1:Source']);
    for (const decide of [acceptAllSuggestions, rejectAllSuggestions])
      expect(footnoteParts(runCommand(split, decide))).toEqual(['marker:n1', 'entry:n1:Source']);
  });

  it('DOCE-FOOTNOTES-1.3 DOCE-SUGGESTIONS-1.9 lists the note once while a join is pending, its id kept once accepted', () => {
    const joined = suggestAs(caretAt(noted(), 'Second'), joinBackward);
    expect(footnoteParts(joined)).toEqual(['marker:n1', 'entry:n1:Source']);
    expect(footnoteParts(runCommand(joined, acceptAllSuggestions))).toEqual([
      'marker:n1',
      'entry:n1:Source',
    ]);
  });

  it('DOCE-FOOTNOTES-1.8 DOCE-SUGGESTIONS-1.4 leaves the marker and its entry unmarked by a split or a join, which copy nothing', () => {
    const split = suggestAs(caretAt(noted(), ' goes'), splitBlock);
    expect(markerMarks(split)).toEqual([]);
    expect(marked(split)).toEqual([]);
    expect(marked(suggestAs(caretAt(noted(), 'Second'), joinBackward))).toEqual([]);
  });

  it('DOCE-FOOTNOTES-1.8 keeps the entry of a suggested footnote marked inserted across a split', () => {
    const inserted = suggestAs(
      caretAt(noted(), 'Second', 'Second'.length),
      insertFootnote({ newId: () => 'n0' }),
    );
    expect(marked(inserted)).toEqual(['n0:insertion']);
    const split = suggestAs(caretAt(inserted, 'paragraph'), splitBlock);
    expect(marked(split)).toEqual(['n0:insertion']);
  });
});
