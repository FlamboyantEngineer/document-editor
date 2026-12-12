import { EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { node, page, pagesDocument } from '../../test/pages-fixtures.js';
import { positionOf } from '../../test/projection-fixtures.js';
import { createProjectionMap } from './projection-map.js';
import { canonicalSelection, selectionAcrossBreak } from './selection-mirror.js';

function fragments(code: boolean) {
  const part = (text: string, index: number) => {
    const attrs = { dataId: 'abc01234', splitPartIndex: index };
    const content = [documentSchema.text(text)];
    if (!code) return node('paragraph', attrs, content);
    return node('code_figure', { ...attrs, dataId: 'abc04567' }, [
      node('code_caption', null, [documentSchema.text('Example')]),
      node('code_block', { ...attrs, codeBlockContinued: index > 0 }, content),
    ]);
  };
  const doc = pagesDocument([page([part('First', 0)]), page([part('Next', 1)])]);
  return { doc, head: positionOf(doc, 'First') + 5, tail: positionOf(doc, 'Next') };
}

describe('horizontal arrows across pages', () => {
  it.each([1, -1] as const)(
    'DOCE-PAGINATION-7.11 selects only the adjacent character at a soft page break in direction %i',
    (direction) => {
      const { doc, head, tail } = fragments(false);
      const map = createProjectionMap(doc);
      const selection = TextSelection.create(doc, direction > 0 ? head : tail);
      const state = EditorState.create({ doc, selection });
      const tr = selectionAcrossBreak(state, map, { direction, extend: true });
      const anchor = direction > 0 ? tail : head;
      expect(tr?.selection.anchor).toBe(anchor);
      expect(tr?.selection.head).toBe(anchor + direction);
      expect(tr && doc.textBetween(tr.selection.from, tr.selection.to)).toBe(
        direction > 0 ? 'N' : 't',
      );
      expect(tr?.scrolledIntoView).toBe(true);
    },
  );

  it.each([1, -1] as const)(
    'DOCE-PAGINATION-7.11 moves past the omitted newline between code fragments in direction %i',
    (direction) => {
      const { doc, head, tail } = fragments(true);
      const map = createProjectionMap(doc);
      const selection = TextSelection.create(doc, direction > 0 ? head : tail);
      const state = EditorState.create({ doc, selection });
      const moved = selectionAcrossBreak(state, map, { direction, extend: false });
      expect(moved?.selection.empty).toBe(true);
      expect(moved?.selection.head).toBe(direction > 0 ? tail : head);
      const range = selectionAcrossBreak(state, map, { direction, extend: true });
      const whole = range && canonicalSelection(map, range.selection, map.canonical);
      expect(whole && map.canonical.textBetween(whole.from, whole.to)).toBe('\n');
    },
  );
});
