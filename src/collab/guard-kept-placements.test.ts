// A guard places its anchors once for each reading of the shadow's content and keeps them, with the
// positions they were placed by, while no change moves the shadow's content (DOCE-COLLAB-7.2): a
// change the shadow already holds, as the room's own copy of an admitted one, places nothing again.
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, type Transaction } from '@y/y';
import type { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import type { DocumentFile } from '../model/index.js';
import { writeRoomDocument } from './convert.js';
import { readContent } from './delta.js';
import { diffNodes } from './diff.js';
import { watchGuardSnapshots } from './guard-snapshots.js';
import { resolveRoomScope } from './room-scope.js';

const FILE: DocumentFile = {
  formatVersion: 1,
  template: null,
  sections: [
    {
      name: null,
      content: ['The first paragraph.', 'The second paragraph.'].map((text, index) => ({
        type: 'paragraph',
        attrs: { id: `p000000${String(index)}` },
        content: [{ type: 'text', text }],
      })),
    },
  ],
};

function held(doc: Doc): Node {
  const content = readContent(schema, doc.get('content'));
  if (!content) throw new Error('No content.');
  return content;
}

// A room whose second paragraph holds another writer's suggested insertion.
function room(): Doc {
  const doc = new Doc();
  writeRoomDocument(doc, FILE, { schema });
  const before = held(doc);
  let at = 0;
  before.descendants((node, pos) => {
    if (node.isText && node.text?.startsWith('The second')) at = pos + 4;
  });
  const mark = schema.marks['insertion']?.create({ dataId: 's1', dataAuthor: 'reviewer' });
  if (!mark) throw new Error('No insertion mark.');
  const after = EditorState.create({ doc: before }).tr.addMark(at, at + 6, mark).doc;
  doc.get('content').applyDelta(diffNodes(before, after) as never);
  return doc;
}

// Types `text` at the start of the first paragraph, in a transaction of its own.
function typeAtStart(doc: Doc, text: string): Transaction {
  const before = held(doc);
  const after = EditorState.create({ doc: before }).tr.insertText(text, firstText(before)).doc;
  let captured: Transaction | null = null;
  doc.transact((transaction) => {
    captured = transaction;
    doc.get('content').applyDelta(diffNodes(before, after) as never);
  });
  return captured as unknown as Transaction;
}

function firstText(doc: Node): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.isText) at = pos;
    return at < 0;
  });
  return at;
}

describe('the anchors a guard keeps', () => {
  it('DOCE-COLLAB-7.2 keeps the capture through a change the shadow already holds, and places again after a change', () => {
    const shadow = room();
    const scope = resolveRoomScope(shadow);
    const snapshots = watchGuardSnapshots(shadow, { scopes: [scope], schema });
    const writer = new Doc();
    applyUpdate(writer, encodeStateAsUpdate(shadow));
    const vector = encodeStateVector(writer);
    typeAtStart(writer, 'X');
    const update = encodeStateAsUpdate(writer, vector);
    let first: Transaction | null = null;
    shadow.transact((transaction) => {
      first = transaction;
      applyUpdate(shadow, update);
    });
    let again: Transaction | null = null;
    shadow.transact((transaction) => {
      again = transaction;
      applyUpdate(shadow, update);
    });
    const next = typeAtStart(shadow, 'Y');
    const [placed, kept, after] = [first, again, next].map(
      (transaction) => snapshots.before(transaction as unknown as Transaction)?.[0]?.anchors,
    );
    expect(placed).toHaveLength(1);
    // The same reading of the same shadow content: the capture is the one before.
    expect(after).toBe(kept);
    // The admitted change moved the content: its anchors were placed again, and still name the
    // suggestion where it is.
    expect(kept).not.toBe(placed);
    expect(kept?.map((anchor) => anchor.id)).toEqual(['s1']);
    snapshots.destroy();
  });
});
