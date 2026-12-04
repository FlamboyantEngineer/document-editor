// A change that leaves a restore stale (DOCE-COLLAB-4.14) reaching an editor that does not repair
// it, as a change under one of the host's own origins: the editor shows the run as the shared
// document holds it, not as a repair the editor never sends would leave it.
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from '@y/y';
import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import {
  type HeadlessEditor,
  headlessEditor,
  readFixture,
  sharedDocument,
} from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import type { DocumentFile } from '../model/index.js';

const FILE: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [
            { type: 'text', text: 'The system shall report ' },
            { type: 'text', text: 'each fault', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' within one second.' },
          ],
        },
      ],
    },
  ],
};

const settle = () =>
  new Promise<void>((resolve) => {
    queueMicrotask(resolve);
  });

const strong = () => {
  const type = documentSchema.marks['strong'];
  if (!type) throw new Error('No strong mark in the schema.');
  return type.create();
};

function textAt(doc: Node, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    const at = node.isText ? (node.text ?? '').indexOf(text) : -1;
    if (found < 0 && at >= 0) found = pos + at;
    return found < 0;
  });
  if (found < 0) throw new Error(`No "${text}" in the document.`);
  return found;
}

const sendTo = (from: HeadlessEditor, to: Doc, origin: string) =>
  applyUpdate(to, encodeStateAsUpdate(from.doc, encodeStateVector(to)), origin);

describe('a stale restore the reader does not repair', () => {
  it('DOCE-COLLAB-4.14 shows a run a change under the host’s own origin spread as the shared document holds it', async () => {
    const content = readFixture(FILE);
    const reader = headlessEditor(content, { isRemoteOrigin: (from) => from === 'network' });
    const writer = (): HeadlessEditor => {
      const doc = new Doc();
      applyUpdate(doc, encodeStateAsUpdate(reader.doc));
      return headlessEditor(content, { doc });
    };
    const [paster, remover] = [writer(), writer()];
    const at = textAt(paster.state.doc, 'ea') + 2;
    paster.dispatch(paster.state.tr.insert(at, documentSchema.text('XY')));
    const from = textAt(remover.state.doc, 'each');
    remover.dispatch(remover.state.tr.removeMark(from, from + 'each fault'.length, strong()));
    await settle();
    sendTo(remover, reader.doc, 'network');
    await settle();
    // The paste comes back under the host's own origin, a change the reader does not repair.
    sendTo(paster, reader.doc, 'restored');
    await settle();
    const shared = sharedDocument(reader.doc);
    expect(shared?.textContent).toBe('The system shall report eaXYch fault within one second.');
    expect(reader.state.doc.toJSON()).toEqual(shared?.toJSON());
  });
});
