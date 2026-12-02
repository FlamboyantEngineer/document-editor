// A change of a block's type moved after changes from elsewhere (DOCE-COLLAB-4.8): made again
// where the shared steps put it, or dropped where that place cannot hold the type.

import type { Node } from 'prosemirror-model';
import { wrapInList } from 'prosemirror-schema-list';
import { EditorState, TextSelection } from 'prosemirror-state';
import { Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import type { DocumentFile } from '../model/index.js';
import { rebaseSteps } from './rebase.js';

const BASE = readFixture({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text: 'one' }] },
      ],
    },
  ],
} as DocumentFile);

const startOf = (doc: Node, text: string) => {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isTextblock && node.textContent === text) found = pos;
    return found < 0;
  });
  return found;
};

describe('local steps moved after shared ones (DOCE-COLLAB-4.8)', () => {
  it('drops a change of type the place the shared steps moved its block to cannot take', () => {
    const local = new Transform(BASE).setNodeMarkup(startOf(BASE, 'one'), schema.nodes['heading'], {
      level: 1,
      dataId: 'a0000001',
    }).steps;
    let state = EditorState.create({ doc: BASE });
    state = state.apply(
      state.tr.setSelection(TextSelection.create(BASE, startOf(BASE, 'one') + 1)),
    );
    const shared: Transform['steps'] = [];
    wrapInList(schema.nodes['bullet_list'] as never)(state, (tr) => shared.push(...tr.steps));
    const tr = new Transform(BASE);
    expect(() => rebaseSteps(tr, { base: BASE, local, shared })).not.toThrow();
    expect(tr.doc.check()).toBeUndefined();
  });
});
