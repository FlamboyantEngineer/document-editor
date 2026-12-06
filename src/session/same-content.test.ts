// A change of the regions the pagination draws leaves the stored content the same; any change of a
// stored block may change it (DOCE-SESSION-2.1).
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { createMemoryHost } from '../host/memory-host.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import { getRegionKind } from '../model/index.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import { createDocumentSession } from './document-session.js';
import { sameStoredContent } from './same-content.js';

const schema = createDocumentSchema();
const { doc } = readDocumentFile(
  {
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          {
            type: 'paragraph',
            attrs: { id: 'a0000001' },
            content: [{ type: 'text', text: 'One' }],
          },
          {
            type: 'paragraph',
            attrs: { id: 'a0000002' },
            content: [{ type: 'text', text: 'Two' }],
          },
        ],
      },
    ],
  },
  schema,
);
const state = EditorState.create({ doc });

// The position of the first node `matches` accepts.
function positionOf(matches: (node: typeof doc) => boolean): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && matches(node)) found = pos;
    return found < 0;
  });
  return found;
}

describe('sameStoredContent', () => {
  it('DOCE-SESSION-2.1 reads a typed letter as a possible change', () => {
    const at = positionOf((node) => node.isText) + 1;
    expect(sameStoredContent(doc, state.tr.insertText('x', at).doc)).toBe(false);
  });

  it('DOCE-SESSION-2.1 reads an id change as a possible change, which the save then measures', () => {
    const at = positionOf((node) => node.type.name === 'paragraph');
    expect(sameStoredContent(doc, state.tr.setNodeAttribute(at, 'dataId', 'b0000009').doc)).toBe(
      false,
    );
  });

  it('DOCE-SESSION-2.1 reads the same document, or a change of a drawn region alone, as no change', () => {
    expect(sameStoredContent(doc, doc)).toBe(true);
    const at = positionOf((node) => {
      const kind = getRegionKind(node);
      return kind !== null && kind !== 'content';
    });
    if (at < 0) throw new Error('The document draws no region.');
    const region = doc.nodeAt(at);
    if (!region) throw new Error('No region.');
    const key = Object.keys(region.attrs).find((name) => name !== 'dataId') ?? 'dataId';
    const redrawn = state.tr.setNodeAttribute(at, key, 'redrawn').doc;
    expect(redrawn).not.toBe(doc);
    expect(sameStoredContent(doc, redrawn)).toBe(true);
  });
});

describe('a change of a footnote', () => {
  it('DOCE-SESSION-2.1 is saved, though it leaves every block of the body as it was', async () => {
    const host = createMemoryHost({
      documents: [
        {
          id: 'doc',
          content: {
            formatVersion: 1,
            sections: [
              {
                name: null,
                content: [
                  {
                    type: 'paragraph',
                    attrs: { id: 'a0000001' },
                    content: [
                      { type: 'text', text: 'Body' },
                      {
                        type: 'footnote',
                        attrs: { id: 'fn-1', elementId: 'a0000002' },
                        content: [{ type: 'text', text: 'Note' }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    });
    const session = createDocumentSession({ host, documentId: 'doc', mode: 'store' });
    expect(await session.ready).toBe(true);
    session.update((current) => {
      let at = -1;
      current.doc.descendants((node, pos) => {
        if (at < 0 && node.isText && node.text === 'Note') at = pos + 4;
        return at < 0;
      });
      if (at < 0) throw new Error('The footnote has no text.');
      return current.apply(current.tr.insertText(' added', at));
    });
    expect(session.hasUnsavedChanges()).toBe(true);
    expect(await session.flush()).toBe(true);
    const stored = await host.documents.load('doc');
    expect(stored.ok && JSON.stringify(stored.value.content)).toContain('Note added');
    session.close();
  });
});
