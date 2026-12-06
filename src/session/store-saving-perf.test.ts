// @vitest-environment node
// Saving keeps off the writer's keys (DOCE-SESSION-2.1, DOCE-SESSION-2.2): around each save of a
// long document the session writes the document once, and the first key after a save costs what
// any other key costs.
import type { EditorState } from 'prosemirror-state';
import { expect, it } from 'vitest';
import { longDocument } from '../../labs/src/stress/stress-documents.js';
import { withElementIds } from '../engine/element-ids.js';
import { createMemoryHost } from '../host/memory-host.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import { writeDocumentFile } from '../model/format/document-format-write.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import { storedContentKey } from './dirty.js';
import { createDocumentSession, type DocumentSession } from './document-session.js';

// The position after the first character of the document's text.
const afterFirst = (state: EditorState) => {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText) at = pos + 1;
    return at < 0;
  });
  return at;
};

const timed = (run: () => void) => {
  const started = performance.now();
  run();
  return performance.now() - started;
};

const typeKey = (session: DocumentSession) =>
  timed(() => {
    session.update((state: EditorState) =>
      state.apply(state.tr.insertText('x', afterFirst(state))),
    );
  });

it('DOCE-SESSION-2.2 saves a long document with one written copy, and the key after a save costs what others do', async () => {
  // With every element's id, as an editor leaves it: the repair check then walks the whole document.
  const read = readDocumentFile(longDocument(60), createDocumentSchema());
  const content = writeDocumentFile(withElementIds(read.doc));
  const host = createMemoryHost({ documents: [{ id: 'doc', content }] });
  // When the host is asked and when it answers, so the session's own work on each side shows.
  const marks = { asked: 0, answered: 0 };
  const save = host.documents.save.bind(host.documents);
  host.documents.save = async (id, request) => {
    marks.asked = performance.now();
    const saved = await save(id, request);
    marks.answered = performance.now();
    return saved;
  };
  const session = createDocumentSession({ host, documentId: 'doc', mode: 'store' });
  expect(await session.ready).toBe(true);
  const doc = session.document.get()?.state.doc;
  if (!doc) throw new Error('The session has no document.');
  // One written copy and its key, the work a save cannot avoid.
  let written = Infinity;
  const times = { before: Infinity, after: Infinity, firstKey: Infinity, nextKey: Infinity };
  for (let sample = 0; sample < 5; sample += 1) {
    written = Math.min(
      written,
      timed(() => storedContentKey(writeDocumentFile(doc))),
    );
    typeKey(session);
    const started = performance.now();
    await session.save();
    const ended = performance.now();
    times.before = Math.min(times.before, marks.asked - started);
    times.after = Math.min(times.after, ended - marks.answered);
    times.firstKey = Math.min(times.firstKey, typeKey(session));
    times.nextKey = Math.min(times.nextKey, typeKey(session));
    await session.save();
  }
  session.close();
  const report = JSON.stringify({ written, ...times });
  // Before the host: the written copy and its key, little more.
  expect(times.before, report).toBeLessThan(written * 1.25 + 2);
  // After the host: no copy and no key, only the repair check's walk, which stops at the first
  // element without an id and builds nothing.
  expect(times.after, report).toBeLessThan(written * 0.4 + 2);
  // The first key after a save measures nothing more than the next.
  expect(times.firstKey, report).toBeLessThan(times.nextKey * 3 + 1);
});
