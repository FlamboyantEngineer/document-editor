import {
  ContentString,
  createAbsolutePositionFromRelativePosition,
  createRelativePositionFromJSON,
  createRelativePositionFromTypeIndex,
  Doc,
  relativePositionToJSON,
} from '@y/y';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { withElementIds } from '../engine/element-ids.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import type { DocumentFile } from '../model/index.js';
import { readContent, writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { unitAt } from './flow.js';
import type { RelativeJSON } from './guard-items.js';
import { createGuardPositions } from './guard-positions.js';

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
function characterOf(value: RelativeJSON | null, doc: Doc): string | null {
  const absolute = createAbsolutePositionFromRelativePosition(
    createRelativePositionFromJSON(value),
    doc,
  );
  const item = absolute && unitAt(expectPresent(absolute.type), absolute.index);
  return item?.item.content instanceof ContentString
    ? (item.item.content.str[item.offset] ?? null)
    : null;
}

describe('guard positions', () => {
  it('DOCE-COLLAB-7.2 DOCE-COLLAB-6.10 batches the same relative anchors at every boundary, UTF-16 character and nested/leaf node', () => {
    const doc = new Doc();
    const type = doc.get('content');
    const read = readDocumentFile(file, schema, {}).doc;
    writeContent(type, withElementIds(read, {}));
    const content = readContent(schema, type);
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
    const positions = createGuardPositions(type, content);
    const anchors: { pos: number; relative: RelativeJSON | null }[] = [];
    for (let pos = 0; pos <= content.content.size; pos++) {
      const relative = positions.toRelativeJSON(pos);
      expect(positions.isAt(relative, pos)).toBe(true);
      // A position before a character names that character.
      const after = content.resolve(pos).nodeAfter;
      if (after?.isText) expect(characterOf(relative, doc)).toBe(after.text?.[0]);
      anchors.push({ pos, relative });
    }
    let at = 0;
    content.descendants((node, pos) => {
      if (!at && node.isText) at = pos;
    });
    const tr = EditorState.create({ doc: content }).tr.insertText('Zed ', at);
    type.applyDelta(diffNodes(content, tr.doc));
    expect(readContent(schema, type)?.eq(tr.doc)).toBe(true);
    const moved = createGuardPositions(type, tr.doc);
    // A position inside a surrogate pair names half a character, which an edit need not keep.
    const halves = (pos: number) => /[\uD800-\uDBFF]$/u.test(content.textBetween(0, pos));
    const lost = anchors.filter(
      ({ pos, relative }) => !halves(pos) && !moved.isAt(relative, tr.mapping.map(pos, 1)),
    );
    expect(lost.map(({ pos }) => [pos, content.textBetween(0, pos)])).toEqual([]);
    const unrelated = doc.get('other');
    unrelated.insert(0, 'Other');
    const elsewhere = relativePositionToJSON(createRelativePositionFromTypeIndex(unrelated, 1));
    expect(moved.isAt(elsewhere, 0)).toBe(false);
    doc.destroy();
  });
});
