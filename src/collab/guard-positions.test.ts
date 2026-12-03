import * as Y from '@y/y';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { withElementIds } from '../engine/element-ids.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import type { DocumentFile } from '../model/index.js';
import { readContent, writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { unitAt } from './flow.js';
import { createGuardPositions } from './guard-positions.js';
import { toRelativeJSON } from './relative-positions.js';

const file: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'A😀B' },
            { type: 'lineBreak' },
            { type: 'text', text: 'End' },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nested' }] }],
            },
          ],
        },
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Cell' }] }],
                },
              ],
            },
          ],
        },
        { type: 'paragraph' },
      ],
    },
  ],
};

// The character a relative position names, when it names one.
function characterOf(value: unknown, doc: Y.Doc): string | null {
  const absolute = Y.createAbsolutePositionFromRelativePosition(
    Y.createRelativePositionFromJSON(value),
    doc,
  );
  const item = absolute && unitAt(absolute.type as Y.Type, absolute.index);
  return item?.item.content instanceof Y.ContentString
    ? (item.item.content.str[item.offset] ?? null)
    : null;
}

describe.each(['tree', 'flow'] as const)('in the %s layout', (layout) => {
  it('DOCE-COLLAB-7.2 DOCE-COLLAB-6.10 batches the same relative anchors at every boundary, UTF-16 character and nested/leaf node', () => {
    const doc = new Y.Doc();
    const type = doc.get('content');
    const read = readDocumentFile(file, schema, {}).doc;
    writeContent(type, withElementIds(read, {}), layout);
    const content = readContent(schema, type, layout);
    if (!content) throw new Error('Missing content.');
    content.check();
    const types: string[] = [];
    content.descendants((node) => {
      types.push(node.type.name);
    });
    expect(types).toEqual(
      expect.arrayContaining([
        'hard_break',
        'bullet_list',
        'list_item',
        'table',
        'table_row',
        'table_cell',
      ]),
    );
    const positions = createGuardPositions(type, content, layout);
    const anchors: { pos: number; relative: unknown }[] = [];
    for (let pos = 0; pos <= content.content.size; pos++) {
      const relative = positions.toRelativeJSON(pos);
      if (layout === 'tree')
        expect(relative).toEqual(toRelativeJSON({ type, layout }, content, pos));
      expect(positions.isAt(relative, pos)).toBe(true);
      // A position before a character names that character, in either layout.
      const after = content.resolve(pos).nodeAfter;
      if (after?.isText) expect(characterOf(relative, doc)).toBe(after.text?.[0]);
      anchors.push({ pos, relative });
    }
    let at = 0;
    content.descendants((node, pos) => {
      if (!at && node.isText) at = pos;
    });
    const tr = EditorState.create({ doc: content }).tr.insertText('Zed ', at);
    type.applyDelta(diffNodes(content, tr.doc, { layout }) as never);
    expect(readContent(schema, type, layout)?.eq(tr.doc)).toBe(true);
    const moved = createGuardPositions(type, tr.doc, layout);
    // A position inside a surrogate pair names half a character, which an edit need not keep.
    const halves = (pos: number) => /[\uD800-\uDBFF]$/u.test(content.textBetween(0, pos));
    const lost = anchors.filter(
      ({ pos, relative }) => !halves(pos) && !moved.isAt(relative, tr.mapping.map(pos, 1)),
    );
    expect(lost.map(({ pos }) => [pos, content.textBetween(0, pos)])).toEqual([]);
    const unrelated = doc.get('other');
    unrelated.insert(0, 'Other');
    const elsewhere = Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(unrelated, 1));
    expect(moved.isAt(elsewhere, 0)).toBe(false);
    doc.destroy();
  });
});
