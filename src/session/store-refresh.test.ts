import { Plugin, TextSelection } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { deferred } from '../../test/deferred.js';
import type { DocumentStoreAdapter, EditorHost } from '../host/adapters.js';
import { createMemoryHost } from '../host/memory-host.js';
import type { DocumentFile, StoredNode } from '../model/format/document-format.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import { createDocumentSession, type DocumentSession } from './document-session.js';

const paragraph = (id: string, text: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});

const DOCUMENT: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [paragraph('a0000001', 'First'), paragraph('a0000002', 'Second')],
    },
  ],
};

// A memory host whose store tells of no saves, so only a conflicting save brings others' changes.
function hostWithoutFeed(content: DocumentFile = DOCUMENT): EditorHost {
  const host = createMemoryHost({ documents: [{ id: 'doc', content }] });
  const { load, save }: DocumentStoreAdapter = host.documents;
  return { ...host, documents: { load, save } };
}

const open = (host: EditorHost) =>
  createDocumentSession({ host, documentId: 'doc', mode: 'store', autosaveDelay: 60_000 });

const shownDoc = (session: DocumentSession) => {
  const document = session.document.get();
  if (!document) throw new Error('The session has no document.');
  return document.state.doc;
};

// Each paragraph's text, in order.
const paragraphs = (session: DocumentSession) => {
  const found: string[] = [];
  shownDoc(session).descendants((node) => {
    if (node.type.name === 'paragraph') found.push(node.textContent);
    return !node.isTextblock;
  });
  return found;
};

// The position at the end of the paragraph with this text.
function endOf(session: DocumentSession, text: string): number {
  let at = -1;
  shownDoc(session).descendants((node, pos) => {
    if (node.isTextblock && node.textContent === text) at = pos + 1 + node.content.size;
    return at < 0 && !node.isTextblock;
  });
  if (at < 0) throw new Error(`No paragraph reads ${text}.`);
  return at;
}

// Types at the end of a paragraph, leaving the caret after the text typed.
function typeAt(session: DocumentSession, paragraphText: string, text: string) {
  const at = endOf(session, paragraphText);
  session.update((state) => {
    const tr = state.tr.insertText(text, at);
    return state.apply(tr.setSelection(TextSelection.create(tr.doc, at + text.length)));
  });
}

// Splits a paragraph at its end, as Enter does: a change of structure, which gives every element
// that has no id one.
function pressEnterAfter(session: DocumentSession, paragraphText: string) {
  const at = endOf(session, paragraphText);
  session.update((state) => {
    const tr = state.tr.split(at);
    return state.apply(tr.setSelection(TextSelection.create(tr.doc, at + 2)));
  });
}

// Another writer's save, changing the stored paragraph with an id to a new text, and the template
// the document pins when one is given.
async function saveAsAnotherWriter(
  host: EditorHost,
  { id, text, template }: { id: string; text: string; template?: DocumentFile['template'] },
) {
  const stored = await host.documents.load('doc');
  if (!stored.ok) throw new Error('The document is not stored.');
  const content = structuredClone(stored.value.content);
  const [section] = content.sections;
  if (!section) throw new Error('The document has no section.');
  section.content = section.content.map((node) =>
    node.attrs?.id === id ? paragraph(id, text) : node,
  );
  if (template) content.template = template;
  await host.documents.save('doc', { content, baseRevision: stored.value.revision });
}

const storedText = async (host: EditorHost) => {
  const loaded = await host.documents.load('doc');
  return loaded.ok ? JSON.stringify(loaded.value.content) : '';
};

const file = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ id: 's0000001', content }],
});
const first = (text: string, ...children: StoredNode[]): StoredNode => ({
  type: 'blockquote',
  attrs: { id: 'b0000001' },
  content: [paragraph('a0000001', text), ...children],
});

const second = (text: string, ...children: StoredNode[]): StoredNode => ({
  type: 'blockquote',
  attrs: { id: 'b0000002' },
  content: [paragraph('a0000002', text), ...children],
});

describe('store-mode merges', () => {
  it('DOCE-SESSION-4.1 saves both quotes after concurrent moves would nest each inside the other', async () => {
    const host = hostWithoutFeed(file(first('First'), second('Second')));
    const session = open(host);
    try {
      expect(await session.ready).toBe(true);
      const mine = file(second('Second', first('First, mine')));
      session.update((state) => {
        const { doc } = readDocumentFile(mine, state.schema);
        return state.apply(state.tr.replaceWith(0, state.doc.content.size, doc.content));
      });
      const theirs = file(first('First', second('Second, theirs')));
      expect(
        await host.documents.save('doc', { content: theirs, baseRevision: 'rev-1' }),
      ).toMatchObject({ ok: true });

      expect(await session.flush()).toBe(true);
      expect(session.conflicts.get()).toEqual([]);
      expect(paragraphs(session)).toEqual(['Second, theirs', 'First, mine']);
      expect(await host.documents.load('doc')).toMatchObject({
        ok: true,
        value: { content: file(second('Second, theirs', first('First, mine'))) },
      });
    } finally {
      session.close();
    }
  });

  it('DOCE-SESSION-4.1 saves the reader’s edit inside the new section another writer moved it to', async () => {
    const host = hostWithoutFeed();
    const session = open(host);
    await session.ready;
    typeAt(session, 'First', ', mine');
    const content = {
      ...DOCUMENT,
      sections: [
        { name: null, content: [paragraph('a0000002', 'Second')] },
        { id: 's0000002', name: 'New section', content: [paragraph('a0000001', 'First')] },
      ],
    };
    expect(await host.documents.save('doc', { content, baseRevision: 'rev-1' })).toMatchObject({
      ok: true,
    });
    expect(await session.flush()).toBe(true);
    expect(session.conflicts.get()).toEqual([]);
    const reopened = open(host);
    expect(await reopened.ready).toBe(true);
    expect(paragraphs(reopened)).toEqual(['Second', 'First, mine']);
    expect(await host.documents.load('doc')).toMatchObject({
      ok: true,
      value: {
        content: {
          sections: [
            { name: null },
            { name: 'New section', content: [{ content: [{ text: 'First, mine' }] }] },
          ],
        },
      },
    });
    session.close();
    reopened.close();
  });

  it('DOCE-SESSION-4.1 merges a conflicting save that changed other blocks, without a prompt', async () => {
    const host = hostWithoutFeed();
    const session = open(host);
    await session.ready;
    await saveAsAnotherWriter(host, { id: 'a0000002', text: 'Second, theirs' });
    typeAt(session, 'First', ', mine');
    await session.save();
    expect(session.conflicts.get()).toEqual([]);
    expect(paragraphs(session)).toEqual(['First, mine', 'Second, theirs']);
    expect(session.status.get()).toMatchObject({ save: 'dirty', error: null });
    expect(await session.flush()).toBe(true);
    const stored = await storedText(host);
    expect(stored).toContain('First, mine');
    expect(stored).toContain('Second, theirs');
  });

  it('DOCE-SESSION-2.5 saves the merge when a flush meets another writer’s save', async () => {
    const host = hostWithoutFeed();
    const session = open(host);
    await session.ready;
    await saveAsAnotherWriter(host, { id: 'a0000002', text: 'Second, theirs' });
    typeAt(session, 'First', ', mine');
    expect(await session.flush()).toBe(true);
    expect(session.status.get()).toMatchObject({ save: 'saved', error: null, dirty: false });
    const stored = await storedText(host);
    expect(stored).toContain('First, mine');
    expect(stored).toContain('Second, theirs');
  });

  it('DOCE-SESSION-4.1 keeps the reader’s caret through the merge', async () => {
    const host = hostWithoutFeed();
    const session = open(host);
    await session.ready;
    await saveAsAnotherWriter(host, { id: 'a0000001', text: 'First, theirs' });
    typeAt(session, 'Second', ', mine');
    const caret = endOf(session, 'Second, mine');
    await session.save();
    expect(paragraphs(session)).toEqual(['First, theirs', 'Second, mine']);
    expect(session.document.get()?.state.selection.head).toBe(caret + ', theirs'.length);
  });

  it('DOCE-SESSION-4.1 merges two writers’ changes to a stored document that has no element ids', async () => {
    const stored: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'First' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Second' }] },
          ],
        },
      ],
    };
    const host = hostWithoutFeed(stored);
    const ada = open(host);
    const grace = open(host);
    await ada.ready;
    await grace.ready;
    pressEnterAfter(ada, 'First');
    await ada.save();
    pressEnterAfter(grace, 'Second');
    await grace.save();
    expect(grace.conflicts.get()).toEqual([]);
    expect(paragraphs(grace)).toEqual(['First', '', 'Second', '']);
    expect(await grace.flush()).toBe(true);
  });

  it('DOCE-SESSION-4.2 holds the save until the reader settles a block both changed', async () => {
    const host = hostWithoutFeed();
    const session = open(host);
    await session.ready;
    await saveAsAnotherWriter(host, { id: 'a0000001', text: 'First, theirs' });
    typeAt(session, 'First', ', mine');
    await session.save();
    expect(session.conflicts.get()).toMatchObject([{ id: 'a0000001' }]);
    expect(session.status.get()).toMatchObject({ save: 'error', error: { kind: 'conflict' } });
    expect(paragraphs(session)).toEqual(['First, mine', 'Second']);
    expect(await session.flush()).toBe(false);
    expect(await storedText(host)).not.toContain('First, mine');
    await session.resolveConflict('a0000001', 'theirs');
    expect(session.conflicts.get()).toEqual([]);
    expect(paragraphs(session)).toEqual(['First, theirs', 'Second']);
    expect(session.hasUnsavedChanges()).toBe(false);
  });

  it('DOCE-SESSION-4.2 keeps a section conflict through another save and persists the chosen deletion', async () => {
    const first = { id: 's0000001', name: null, content: [paragraph('a0000001', 'First')] };
    const second = { id: 's0000002', name: null, content: [paragraph('a0000002', 'Second')] };
    const stored = { ...DOCUMENT, sections: [first, second] };
    const host = createMemoryHost({ documents: [{ id: 'doc', content: stored }] });
    const session = open(host);
    try {
      expect(await session.ready).toBe(true);
      session.update((state) =>
        state.apply(state.tr.delete(state.doc.child(0).nodeSize, state.doc.content.size)),
      );
      const changed = { ...second, content: [paragraph('a0000002', 'Second, theirs')] };
      const firstSave = await host.documents.save('doc', {
        content: { ...stored, sections: [first, changed] },
        baseRevision: 'rev-1',
      });
      if (!firstSave.ok) throw new Error('Could not save the changed section.');
      await vi.waitFor(() => expect(session.conflicts.get()).toMatchObject([{ id: second.id }]));
      const unrelated = { ...first, content: [paragraph('a0000001', 'First, theirs')] };
      const secondSave = await host.documents.save('doc', {
        content: { ...stored, sections: [unrelated, changed] },
        baseRevision: firstSave.value.revision,
      });
      if (!secondSave.ok) throw new Error('Could not save the unrelated edit.');
      await vi.waitFor(() =>
        expect(paragraphs(session)).toEqual(['First, theirs', 'Second, theirs']),
      );
      expect(session.conflicts.get()).toMatchObject([{ id: second.id }]);
      const latest = { ...second, content: [paragraph('a0000002', 'Second, again')] };
      expect(
        await host.documents.save('doc', {
          content: { ...stored, sections: [unrelated, latest] },
          baseRevision: secondSave.value.revision,
        }),
      ).toMatchObject({ ok: true });
      await vi.waitFor(() =>
        expect(session.conflicts.get()).toMatchObject([
          { id: second.id, mine: null, theirs: latest },
        ]),
      );
      expect(await session.flush()).toBe(false);

      await session.resolveConflict(second.id, 'mine');
      expect(session.conflicts.get()).toEqual([]);
      expect(await session.flush()).toBe(true);
      expect(await storedText(host)).not.toContain(second.id);
      expect(await storedText(host)).toContain('First, theirs');
    } finally {
      session.close();
    }
  });

  it('DOCE-SESSION-4.2 DOCE-SESSION-6.2 DOCE-HOST-1.19 restores choices before a listener can save over another writer', async () => {
    const host = hostWithoutFeed();
    const session = open(host);
    await session.ready;
    typeAt(session, 'First', ', mine');
    await saveAsAnotherWriter(host, { id: 'a0000001', text: 'First, theirs' });
    expect(await session.save()).toBe(false);
    session.close();

    const reopened = open(host);
    try {
      expect(await reopened.ready).toBe(true);
      const stop = reopened.document.subscribe(() => void reopened.save());
      expect(await reopened.restoreDraft()).toBe(true);
      stop();
      expect(await reopened.flush()).toBe(false);
      expect(await storedText(host)).toContain('First, theirs');
      expect(reopened.conflicts.get()).toMatchObject([{ id: 'a0000001' }]);
      expect(reopened.status.get()).toMatchObject({ dirty: true, error: { kind: 'conflict' } });
      await reopened.resolveConflict('a0000001', 'both');
      expect(await reopened.flush()).toBe(true);
      expect(paragraphs(reopened)).toEqual(['First, mine', 'First, theirs', 'Second']);
    } finally {
      reopened.close();
    }
  });

  it('DOCE-SESSION-4.2 DOCE-SESSION-5.1 DOCE-SESSION-6.3 keeps a pending deletion even when the visible text is already saved', async () => {
    const host = hostWithoutFeed();
    const session = open(host);
    await session.ready;
    const end = endOf(session, 'Second');
    session.update((state) => state.apply(state.tr.delete(end - 'Second'.length - 1, end + 1)));
    await saveAsAnotherWriter(host, { id: 'a0000002', text: 'Second, theirs' });
    expect(await session.save()).toBe(false);
    expect(paragraphs(session)).toEqual(['First', 'Second, theirs']);
    expect(session.hasUnsavedChanges()).toBe(true);
    expect(session.status.get()).toMatchObject({ dirty: true, error: { kind: 'conflict' } });
    session.close();

    const reopened = open(host);
    try {
      expect(await reopened.ready).toBe(true);
      expect(await reopened.restoreDraft()).toBe(true);
      expect(reopened.conflicts.get()).toMatchObject([{ id: 'a0000002', mine: null }]);
      await reopened.resolveConflict('a0000002', 'mine');
      expect(await reopened.flush()).toBe(true);
      expect(await storedText(host)).not.toContain('Second');
    } finally {
      reopened.close();
    }
  });

  it.each(['deleted', 'edited'])(
    'DOCE-SESSION-6.4 restores a pending deletion without history after the other writer %s the block',
    async (change) => {
      const host = { ...hostWithoutFeed(), versions: undefined };
      const session = open(host);
      try {
        expect(await session.ready).toBe(true);
        const end = endOf(session, 'Second');
        session.update((state) => state.apply(state.tr.delete(end - 'Second'.length - 1, end + 1)));
        await saveAsAnotherWriter(host, { id: 'a0000002', text: 'Second, theirs' });
        expect(await session.save()).toBe(false);
        expect(session.conflicts.get()).toMatchObject([{ id: 'a0000002', mine: null }]);
      } finally {
        session.close();
      }

      const latest = paragraph('a0000002', 'Second, newer');
      const content = [paragraph('a0000001', 'First')];
      if (change === 'edited') content.push(latest);
      expect(
        await host.documents.save('doc', {
          content: { ...DOCUMENT, sections: [{ name: null, content }] },
          baseRevision: 'rev-2',
        }),
      ).toMatchObject({ ok: true });

      const reopened = open(host);
      try {
        expect(await reopened.ready).toBe(true);
        expect(await reopened.restoreDraft()).toBe(true);
        if (change === 'edited') {
          expect(reopened.conflicts.get()).toMatchObject([
            { id: 'a0000002', mine: null, theirs: latest },
          ]);
          expect(paragraphs(reopened)).toEqual(['First', 'Second, newer']);
          expect(await reopened.flush()).toBe(false);
          await reopened.resolveConflict('a0000002', 'mine');
        }
        expect(reopened.conflicts.get()).toEqual([]);
        expect(paragraphs(reopened)).toEqual(['First']);
        expect(await reopened.flush()).toBe(true);
        expect(await storedText(host)).not.toContain('Second');
      } finally {
        reopened.close();
      }
    },
  );

  it('DOCE-SESSION-6.4 merges a draft with pending choices into the current revision before saving', async () => {
    const host = hostWithoutFeed();
    const session = open(host);
    await session.ready;
    typeAt(session, 'First', ', mine');
    await saveAsAnotherWriter(host, { id: 'a0000001', text: 'First, theirs' });
    expect(await session.save()).toBe(false);
    session.close();
    await saveAsAnotherWriter(host, { id: 'a0000002', text: 'Second, newer' });

    const reopened = open(host);
    try {
      expect(await reopened.ready).toBe(true);
      expect(await reopened.restoreDraft()).toBe(true);
      expect(paragraphs(reopened)).toEqual(['First, mine', 'Second, newer']);
      expect(reopened.conflicts.get()).toMatchObject([{ id: 'a0000001' }]);
      expect(await reopened.flush()).toBe(false);
      await reopened.resolveConflict('a0000001', 'mine');
      expect(await reopened.save()).toBe(true);
      expect(await storedText(host)).toContain('First, mine');
      expect(await storedText(host)).toContain('Second, newer');
    } finally {
      reopened.close();
    }
  });

  it('DOCE-SESSION-4.2 keeps a conflict when the editor refuses its resolution', async () => {
    const first = { id: 's0000001', content: [paragraph('a0000001', 'First')] };
    const second = { id: 's0000002', content: [paragraph('a0000002', 'Second')] };
    const stored = { ...DOCUMENT, sections: [first, second] };
    const host = hostWithoutFeed(stored);
    const session = open(host);
    try {
      expect(await session.ready).toBe(true);
      session.update((state) =>
        state.apply(state.tr.delete(state.doc.child(0).nodeSize, state.doc.content.size)),
      );
      const changed = { ...second, content: [paragraph('a0000002', 'Second, theirs')] };
      await host.documents.save('doc', {
        content: { ...stored, sections: [first, changed] },
        baseRevision: 'rev-1',
      });
      await session.save();
      expect(session.conflicts.get()).toMatchObject([{ id: second.id }]);
      let refuse = true;
      session.update((state) =>
        state.reconfigure({
          plugins: [
            ...state.plugins,
            new Plugin({ filterTransaction: (tr) => !refuse || !tr.docChanged }),
          ],
        }),
      );
      await session.resolveConflict(second.id, 'mine');
      expect(session.conflicts.get()).toMatchObject([{ id: second.id }]);
      expect(await session.flush()).toBe(false);
      expect(paragraphs(session)).toEqual(['First', 'Second, theirs']);

      refuse = false;
      await session.resolveConflict(second.id, 'mine');
      expect(await session.flush()).toBe(true);
      expect(session.conflicts.get()).toEqual([]);
      expect(paragraphs(session)).toEqual(['First']);
    } finally {
      session.close();
    }
  });

  it('DOCE-SESSION-4.2 keeps a stored section id separate from an anonymous position key', async () => {
    const first = { id: '#1', content: [paragraph('a0000001', 'Identified')] };
    const second = { content: [paragraph('a0000002', 'Anonymous')] };
    const host = hostWithoutFeed({ ...DOCUMENT, sections: [first, second] });
    const session = open(host);
    try {
      expect(await session.ready).toBe(true);
      typeAt(session, 'Identified', ', mine');
      await saveAsAnotherWriter(host, { id: 'a0000001', text: 'Identified, theirs' });
      expect(await session.flush()).toBe(false);
      expect(session.conflicts.get()).toMatchObject([{ id: 'a0000001' }]);
      expect(paragraphs(session)).toEqual(['Identified, mine', 'Anonymous']);
      await session.resolveConflict('a0000001', 'mine');
      expect(await session.flush()).toBe(true);
      expect(await host.documents.load('doc')).toMatchObject({
        ok: true,
        value: {
          content: {
            sections: [{ ...first, content: [paragraph('a0000001', 'Identified, mine')] }, second],
          },
        },
      });
    } finally {
      session.close();
    }
  });

  it('DOCE-SESSION-4.2 keeps both texts when the reader asks, then saves', async () => {
    const host = hostWithoutFeed();
    const session = open(host);
    await session.ready;
    await saveAsAnotherWriter(host, { id: 'a0000001', text: 'First, theirs' });
    typeAt(session, 'First', ', mine');
    await session.save();
    await session.resolveConflict('a0000001', 'both');
    expect(paragraphs(session)).toEqual(['First, mine', 'First, theirs', 'Second']);
    expect(session.status.get().save).toBe('dirty');
    expect(await session.flush()).toBe(true);
    expect(await storedText(host)).toContain('First, mine');
  });

  it('DOCE-SESSION-4.2 keeps a conflict not yet settled when another save is taken in', async () => {
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const session = open(host);
    await session.ready;
    typeAt(session, 'First', ', mine');
    await saveAsAnotherWriter(host, { id: 'a0000001', text: 'First, theirs' });
    await vi.waitFor(() => expect(session.conflicts.get()).toMatchObject([{ id: 'a0000001' }]));
    await saveAsAnotherWriter(host, { id: 'a0000002', text: 'Second, theirs' });
    await vi.waitFor(() => expect(paragraphs(session)).toEqual(['First, mine', 'Second, theirs']));
    expect(session.conflicts.get()).toMatchObject([{ id: 'a0000001' }]);
    expect(session.status.get()).toMatchObject({ save: 'error', error: { kind: 'conflict' } });
    expect(await session.flush()).toBe(false);
    expect(await storedText(host)).not.toContain('First, mine');
  });

  it('DOCE-SESSION-4.2 drops a conflict when a later save holds the reader’s version', async () => {
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const session = open(host);
    await session.ready;
    typeAt(session, 'First', ', mine');
    await saveAsAnotherWriter(host, { id: 'a0000001', text: 'First, theirs' });
    await vi.waitFor(() => expect(session.conflicts.get()).toHaveLength(1));
    await saveAsAnotherWriter(host, { id: 'a0000001', text: 'First, mine' });
    await vi.waitFor(() => expect(session.conflicts.get()).toEqual([]));
    expect(session.status.get()).toMatchObject({ error: null, dirty: false });
  });
});

it('DOCE-SESSION-1.5 DOCE-SESSION-7.1 follows the template a remote save pinned', async () => {
  const old = { formatVersion: 1 as const, id: 'memo', page: { size: 'A4' as const } };
  const next = { formatVersion: 1 as const, id: 'letter', page: { size: 'US Letter' as const } };
  const host = createMemoryHost({
    documents: [
      { id: 'doc', content: { ...DOCUMENT, template: { id: old.id, revision: 'rev-1' } } },
    ],
    templates: [old, next],
  });
  const templates = host.templates;
  if (!templates) throw new Error('The host has no templates.');
  const session = open(host);
  expect(await session.ready).toBe(true);
  const newerOld = await templates.save(old.id, { template: old, baseRevision: 'rev-1' });
  expect(newerOld.ok).toBe(true);
  expect(session.document.get()?.templateUpdate).not.toBeNull();

  const template = { id: next.id, revision: 'rev-1' };
  await saveAsAnotherWriter(host, { id: 'a0000001', text: 'First, changed', template });
  await vi.waitFor(() =>
    expect(session.document.get()).toMatchObject({
      pin: template,
      template: { id: next.id, page: next.page },
      templateUpdate: null,
    }),
  );
  expect(paragraphs(session)).toEqual(['First, changed', 'Second']);
  const newRevision = await templates.save(next.id, { template: next, baseRevision: 'rev-1' });
  if (!newRevision.ok) throw new Error('The template could not be saved.');
  expect(session.document.get()?.templateUpdate).toEqual({
    revision: newRevision.value.revision,
    sequence: newRevision.value.sequence,
  });
  session.close();
});

let release = () => undefined as void;

describe('store-mode refresh', () => {
  it('DOCE-SESSION-7.1 DOCE-SESSION-7.2 applies a metadata-only save without writing the old values back', async () => {
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const session = open(host);
    await session.ready;
    const metadata = { language: 'fr', direction: 'rtl' as const, values: { title: 'Premier' } };
    await host.documents.save('doc', {
      baseRevision: 'rev-1',
      content: { ...DOCUMENT, ...metadata },
    });
    await vi.waitFor(() => expect(shownDoc(session).attrs).toMatchObject(metadata));
    expect(session.hasUnsavedChanges()).toBe(false);
    expect(await session.flush()).toBe(true);
    const stored = await host.documents.load('doc');
    expect(stored).toMatchObject({ value: { revision: 'rev-2', content: metadata } });
    session.close();
  });

  it('DOCE-SESSION-7.1 shows another writer’s save while the reader has no changes', async () => {
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const session = open(host);
    await session.ready;
    await saveAsAnotherWriter(host, { id: 'a0000002', text: 'Second, theirs' });
    await vi.waitFor(() => expect(paragraphs(session)).toEqual(['First', 'Second, theirs']));
    expect(session.status.get()).toMatchObject({ save: 'idle', dirty: false });
  });

  it('DOCE-SESSION-7.1 merges another writer’s save into the reader’s unsaved changes', async () => {
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const session = open(host);
    await session.ready;
    typeAt(session, 'First', ', mine');
    await saveAsAnotherWriter(host, { id: 'a0000002', text: 'Second, theirs' });
    await vi.waitFor(() => expect(paragraphs(session)).toEqual(['First, mine', 'Second, theirs']));
    expect(session.hasUnsavedChanges()).toBe(true);
    await session.save();
    expect(session.status.get()).toMatchObject({ save: 'saved', error: null });
  });

  it('DOCE-SESSION-7.1 keeps what the reader types while a save taken in loads its template', async () => {
    const host = createMemoryHost({
      documents: [{ id: 'doc', content: DOCUMENT }],
      templates: [{ formatVersion: 1, id: 'memo' }],
    });
    const session = open(host);
    await session.ready;
    // The template the other writer pinned loads only once the test lets it.
    const { templates } = host;
    if (!templates) throw new Error('The memory host keeps templates.');
    const load = templates.load.bind(templates);
    let asked = false;
    templates.load = async (...args) => {
      if (args[0] === 'memo') {
        asked = true;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return load(...args);
    };
    await saveAsAnotherWriter(host, {
      id: 'a0000002',
      text: 'Second, theirs',
      template: { id: 'memo', revision: 'rev-1' },
    });
    await vi.waitFor(() => expect(asked).toBe(true));
    typeAt(session, 'First', ', typed meanwhile');
    release();
    await vi.waitFor(() => expect(paragraphs(session)).toContain('Second, theirs'));
    expect(paragraphs(session)).toEqual(['First, typed meanwhile', 'Second, theirs']);
    expect(session.document.get()?.pin).toEqual({ id: 'memo', revision: 'rev-1' });
    expect(session.hasUnsavedChanges()).toBe(true);
  });

  it('DOCE-SESSION-7.1 does not take in its own saves', async () => {
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const session = open(host);
    await session.ready;
    typeAt(session, 'First', ', mine');
    const before = session.document.get();
    await session.save();
    await Promise.resolve();
    expect(session.document.get()?.state).toBe(before?.state);
  });

  it('DOCE-SESSION-7.1 waits to publish a refresh if a save starts during its load', async () => {
    vi.useFakeTimers();
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const session = open(host);
    try {
      await session.ready;
      const refreshStarted = deferred<void>();
      const finishRefresh = deferred<void>();
      const saveRefused = deferred<void>();
      const finishSave = deferred<void>();
      const load = host.documents.load.bind(host.documents);
      host.documents.load = async (...args) => {
        const result = await load(...args);
        refreshStarted.resolve(undefined);
        await finishRefresh.promise;
        return result;
      };
      const save = host.documents.save.bind(host.documents);
      await save('doc', {
        baseRevision: 'rev-1',
        content: file(paragraph('a0000001', 'First'), paragraph('a0000002', 'Second, theirs')),
      });
      await refreshStarted.promise;
      host.documents.save = async (...args) => {
        const result = await save(...args);
        if (!result.ok) {
          saveRefused.resolve(undefined);
          await finishSave.promise;
        }
        return result;
      };
      typeAt(session, 'First', ', mine');
      const saving = session.save();
      await saveRefused.promise;
      finishRefresh.resolve(undefined);
      await vi.advanceTimersByTimeAsync(0);
      const beforeSaveSettles = paragraphs(session);
      finishSave.resolve(undefined);
      expect(await saving).toBe(false);

      expect(beforeSaveSettles).toEqual(['First, mine', 'Second']);
      expect(paragraphs(session)).toEqual(['First, mine', 'Second, theirs']);
      expect(session.status.get()).toMatchObject({ save: 'dirty', error: null });
      expect(await session.save()).toBe(true);
    } finally {
      session.close();
      vi.useRealTimers();
    }
  });
});

let notify = (_saved: { revision: string; sequence: number }) => {};

it('DOCE-SESSION-1.5 keeps the newest template notice when older notifications arrive late', async () => {
  const pin = { id: 'report', revision: 'rev-1' };
  const host = createMemoryHost({
    documents: [{ id: 'doc', content: { ...DOCUMENT, template: pin } }],
    templates: [{ formatVersion: 1, id: pin.id }],
  });
  if (!host.templates) throw new Error('Missing templates.');
  const session = open({
    ...host,
    templates: {
      ...host.templates,
      subscribe: (_id, listener) => {
        notify = listener;
        return () => {};
      },
    },
  });
  await session.ready;
  for (const sequence of [3, 2, 1]) notify({ revision: `rev-${String(sequence)}`, sequence });
  expect(session.document.get()?.templateUpdate).toEqual({ revision: 'rev-3', sequence: 3 });
  session.close();
});

it('DOCE-SESSION-1.3 ignores a permission event already queued when the session closes', async () => {
  const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
  const granted = await host.permissions.capabilities('doc');
  if (!granted.ok) throw new Error('No capabilities.');
  let deliver = (_next: typeof granted.value) => {};
  const session = open({
    ...host,
    permissions: {
      ...host.permissions,
      subscribe: (_id, listener) => {
        deliver = listener;
        return () => {};
      },
    },
  });
  await session.ready;
  const previous = session.document.get();
  session.close();
  deliver({ ...granted.value, edit: false });
  expect(session.document.get()).toBe(previous);
});
