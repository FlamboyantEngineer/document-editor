import { renderHook } from '@testing-library/react';
import { EditorState } from 'prosemirror-state';
import { expect, it, vi } from 'vitest';
import { parseMarkup } from '../../../test/document-markup.js';
import { listSuggestions, type Suggestion } from '../../engine/suggestion-decisions.js';
import { useReviewNotifications } from './use-change-notifications.js';

it('DOCE-EDITOR-6.10 reports the new range when an edit moves a suggestion', () => {
  const onSuggestionsChange = vi.fn<(suggestions: readonly Suggestion[]) => void>();
  const doc = parseMarkup('<p>Plain <ins data-id="s1">suggestion</ins></p>');
  const initial = EditorState.create({ doc });
  const { rerender } = renderHook(
    (state) => useReviewNotifications(null, { state, onSuggestionsChange }),
    { initialProps: initial },
  );
  const [before] = listSuggestions(doc);
  if (!before) throw new Error('A suggestion was expected');
  const moved = initial.apply(initial.tr.insertText('more ', before.from - 1));
  rerender(moved);
  expect(onSuggestionsChange).toHaveBeenLastCalledWith([
    { ...before, from: before.from + 5, to: before.to + 5 },
  ]);
});
