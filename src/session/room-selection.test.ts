import { EditorState, TextSelection } from 'prosemirror-state';
import { expect, it } from 'vitest';
import { documentWithRegions } from '../../test/pages-fixtures.js';
import { positionOf } from '../../test/projection-fixtures.js';
import { keepRoomSelection } from './room-selection.js';

it('DOCE-SESSION-3.11 restores a backward partial selection to its bodies when sections move', () => {
  const before = documentWithRegions('First body', 'Second body');
  const after = documentWithRegions('Prepended', 'First body', 'Second body');
  const kept = TextSelection.create(
    before,
    positionOf(before, 'Second body') + 6,
    positionOf(before, 'First body') + 6,
  );
  // A host may make its own state with a plain TextSelection and without editing plugins.
  const restored = keepRoomSelection(EditorState.create({ doc: after }), kept);
  expect(restored.selection.anchor).toBe(positionOf(after, 'Second body') + 6);
  expect(restored.selection.head).toBe(positionOf(after, 'First body') + 6);
  const edited = restored.apply(restored.tr.insertText('new')).doc;
  expect(edited.childCount).toBe(3);
  expect(edited.textBetween(0, edited.content.size, '|')).toBe(
    'Header 1|Prepended|Footer 1|Header 2|First new|Footer 2|Header 3| body|Footer 3',
  );
});
