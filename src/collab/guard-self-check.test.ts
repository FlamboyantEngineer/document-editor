// @vitest-environment node
import { createRoomProvider } from '@flamboyantengineer/collaboration-tools/client';
import {
  createMemoryPersistence,
  createRoomServer,
  type RoomEvent,
} from '@flamboyantengineer/collaboration-tools/server';
import { connectToServer } from '@flamboyantengineer/collaboration-tools/testing';
import {
  applyUpdate,
  Doc,
  encodeStateAsUpdate,
  encodeStateVector,
  type Transaction,
  Type,
} from '@y/y';
import { EditorState } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { expectInstance } from '../../test/narrowing.js';
import type { DocumentFile } from '../model/index.js';
import { encodeRoomDocument } from './convert.js';
import { readContent } from './delta.js';
import { diffNodes } from './diff.js';
import type { GuardReplay } from './guard-snapshots.js';
import { replayChange } from './replay.js';
import { createRoomChangeGuard, openGuardWith } from './room-change-guard.js';

const skip = { next: false };

// Replays as the guard does, but misses the one change a test asks it to, as a replay defect would.
const replayMissing: GuardReplay = (...args) => {
  if (skip.next) {
    skip.next = false;
    return;
  }
  replayChange(...args);
};

const file = (text: string): DocumentFile => ({
  formatVersion: 1,
  template: null,
  sections: [
    {
      name: null,
      content: [
        { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text }] },
      ],
    },
  ],
});

function seeded(text: string) {
  const shadow = new Doc();
  applyUpdate(shadow, encodeRoomDocument(file(text), { schema }));
  return shadow;
}

// Where the paragraph's text starts.
const start = (state: EditorState) => {
  let found = -1;
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'paragraph') found = pos + 1;
    return found < 0;
  });
  return found;
};

function edit(doc: Doc, action: (state: EditorState) => EditorState) {
  const held = readContent(schema, doc.get('content'));
  if (!held) throw new Error('Missing seeded content.');
  const next = action(EditorState.create({ doc: held }));
  doc.get('content').applyDelta(diffNodes(held, next.doc));
}

const open = (shadow: Doc) =>
  openGuardWith(
    shadow,
    { schema, permissions: () => ({ edit: true, suggest: true, comment: true, decide: true }) },
    { replay: replayMissing },
  );

describe('DOCE-COLLAB-7.3 guard self-check', () => {
  it('verifies its kept reading against the shadow read from scratch after every change', () => {
    const shadow = seeded('Original');
    const guard = open(shadow);
    expect(guard.verify()).toBe(true);
    for (let step = 0; step < 20; step++) {
      edit(shadow, (state) => state.apply(state.tr.insertText(String(step % 10), 1 + (step % 5))));
      expect(guard.verify()).toBe(true);
    }
    edit(shadow, (state) => state.apply(state.tr.delete(1, 6)));
    expect(guard.verify()).toBe(true);
    guard.destroy();
    shadow.destroy();
  });

  it('DOCE-EMBEDS-1.4 agrees after an inline embed is inserted, updated and removed', () => {
    const shadow = seeded('Original');
    const guard = open(shadow);
    const type = schema.nodes.embed_inline;
    if (!type) throw new Error('No inline embeds.');
    const at = (state: EditorState) => {
      let found = -1;
      state.doc.descendants((node, pos) => {
        if (node.type === type) found = pos;
        return found < 0;
      });
      return found;
    };
    edit(shadow, (state) =>
      state.apply(
        state.tr.insert(2, type.create({ id: 'e0000001', kind: 'cell', source: 'B2', text: '42' })),
      ),
    );
    expect(guard.verify()).toBe(true);
    edit(shadow, (state) => state.apply(state.tr.setNodeAttribute(at(state), 'text', '43')));
    expect(guard.verify()).toBe(true);
    edit(shadow, (state) => state.apply(state.tr.setNodeAttribute(at(state), 'pinned', true)));
    expect(guard.verify()).toBe(true);
    edit(shadow, (state) => state.apply(state.tr.delete(at(state), at(state) + 1)));
    expect(guard.verify()).toBe(true);
    guard.destroy();
    shadow.destroy();
  });

  it('DOCE-COLLAB-4.1 agrees after a writer gives an inline embed a mark together with a new attribute', () => {
    const shadow = seeded('Original');
    const guard = open(shadow);
    const marker = schema.nodes.footnote_reference;
    const insertion = schema.marks.insertion;
    if (!marker || !insertion) throw new Error('No footnote markers or suggested insertions.');
    const mark = insertion.create({ dataId: 's0000001' });
    // The writer's changes reach the shadow as updates, as the server takes them.
    const writer = new Doc();
    applyUpdate(writer, encodeStateAsUpdate(shadow));
    const send = (action: (state: EditorState) => EditorState) => {
      const known = encodeStateVector(shadow);
      edit(writer, action);
      applyUpdate(shadow, encodeStateAsUpdate(writer, known));
    };
    // Suggested text, then a marker beside it, which takes the same mark and a new id later.
    send((state) =>
      state.apply(
        state.tr.replaceWith(start(state), start(state) + 8, [
          schema.text('Cites', [mark]),
          marker.create({ footnoteId: 'n1' }),
          schema.text(' on'),
        ]),
      ),
    );
    expect(guard.verify()).toBe(true);
    send((state) =>
      state.apply(
        state.tr
          .addMark(start(state) + 5, start(state) + 6, mark)
          .setNodeAttribute(start(state) + 5, 'dataId', 'm0000001'),
      ),
    );
    expect(guard.verify()).toBe(true);
    guard.destroy();
    writer.destroy();
    shadow.destroy();
  });

  it('reports a kept reading that missed a change, and a destroyed guard', () => {
    const shadow = seeded('Original');
    const guard = open(shadow);
    skip.next = true;
    edit(shadow, (state) => state.apply(state.tr.insertText('X', start(state))));

    expect(guard.verify()).toBe(false);
    const reopened = open(shadow);
    expect(reopened.verify()).toBe(true);
    reopened.destroy();
    expect(reopened.verify()).toBe(false);
    guard.destroy();
    shadow.destroy();
  });

  it('rebuilds a drifted reading on a real room server with verifyEvery 1, and reports it', async () => {
    const events: RoomEvent[] = [];
    let opens = 0;
    const server = createRoomServer({
      storeDebounceMs: 0,
      host: {
        persistence: createMemoryPersistence(),
        auth: {
          admit: () => Promise.resolve({ ok: true, actor: { id: 'writer' }, access: 'read-write' }),
        },
        events: { emit: (event) => void events.push(event) },
        permissions: {
          rulesFor: () => ({
            verifyEvery: 1,
            openGuard: (shadow) => {
              opens++;
              return open(shadow);
            },
          }),
        },
        seeds: { seed: () => Promise.resolve(encodeRoomDocument(file('Original'), { schema })) },
      },
    });
    const doc = new Doc();
    const provider = createRoomProvider({
      endpoint: 'ws://test/rooms',
      room: 'guarded',
      doc,
      createSocket: connectToServer(server).createSocket,
    });
    try {
      await vi.waitFor(() => expect(provider.getState().synced).toBe(true));
      edit(doc, (state) => state.apply(state.tr.insertText('A', start(state))));
      expect(await provider.whenStored()).toBe(true);
      expect(events.filter((event) => event.type === 'guard-repaired')).toEqual([]);

      skip.next = true;
      edit(doc, (state) => state.apply(state.tr.insertText('B', start(state))));
      expect(await provider.whenStored()).toBe(true);
      expect(events.filter((event) => event.type === 'guard-repaired')).toEqual([
        { type: 'guard-repaired', room: 'guarded', reason: 'reading' },
      ]);
      expect(opens).toBe(2);
      // The rebuilt guard reads the room as it is and keeps admitting the writer's edits.
      edit(doc, (state) => state.apply(state.tr.insertText('C', start(state))));
      expect(await provider.whenStored()).toBe(true);
      expect(provider.getState().refusal).toBeNull();
    } finally {
      provider.destroy();
      await server.close();
      doc.destroy();
    }
  });
});

// A room holding carol's suggestion and a list, so the guard keeps the suggestion's anchors.
async function suggestedRoom() {
  const { applyEdits } = await import('../engine/automation.js');
  const { readDocumentFile, writeDocumentFile } = await import('../model/index.js');
  const listed = file('Logged.');
  listed.sections[0]?.content.push({
    type: 'bulletList',
    attrs: { id: 'a0000002' },
    content: [
      {
        type: 'listItem',
        attrs: { id: 'a0000003' },
        content: [
          {
            type: 'paragraph',
            attrs: { id: 'a0000004' },
            content: [{ type: 'text', text: 'One' }],
          },
        ],
      },
    ],
  });
  const state = EditorState.create({ doc: readDocumentFile(listed, schema).doc });
  const edit = applyEdits(
    state,
    [{ op: 'insertText', at: { elementId: 'a0000001', from: 6 }, text: ' now' }],
    { actor: { id: 'carol', kind: 'human' }, mode: 'suggest', newId: () => 'b0000001' },
  );
  if (!edit.ok) throw new Error(edit.error.message);
  const shadow = new Doc();
  applyUpdate(
    shadow,
    encodeRoomDocument(writeDocumentFile(state.apply(edit.value.tr).doc), { schema }),
  );
  return shadow;
}

const below = (type: Type, index: number) => {
  const child: unknown = type.get(index);
  return expectInstance(child, Type);
};

describe('a guard whose kept reading the room no longer matches', () => {
  it('DOCE-COLLAB-7.3 takes later transactions without throwing while the room holds what its schema cannot read', async () => {
    const shadow = await suggestedRoom();
    const guard = createRoomChangeGuard(shadow, {
      schema,
      permissions: () => ({ edit: true, suggest: true, comment: true, decide: true }),
    });
    const { create } = await import('lib0/delta');
    const body = below(below(below(shadow.get('content'), 0), 0), 1);
    // A trusted server write of a block a newer schema added, before the list.
    body.applyDelta(
      create()
        .retain(1)
        .insert([create('hologram').insert('New').done()])
        .done(),
    );
    expect(() => shadow.transact(() => shadow.get('meta').setAttr('note', 1))).not.toThrow();
    expect(guard.verify()).toBe(false);
    guard.destroy();
  });

  it('DOCE-COLLAB-7.4 still refuses a change on an exact reading whose shared positions cannot be built', async () => {
    const shadow = await suggestedRoom();
    // A writer who may not decide, for whom the guard keeps carol's suggestion where it was; one
    // who may also decide may move it (DOCE-COLLAB-7.2).
    const guard = openGuardWith(
      shadow,
      { schema, permissions: () => ({ edit: true, suggest: true, comment: true, decide: false }) },
      { replay: replayMissing },
    );
    const answers: unknown[] = [];
    const listen = (transaction: Transaction) =>
      answers.push(guard.check({ transaction, actor: { id: 'dave' }, capabilities: new Set() }));
    shadow.on('afterTransaction', listen);
    // The kept reading misses the block this change adds, so its structure is no longer the
    // shared content's: the guard cannot place carol's suggestion, and refuses rather than judge
    // it by its text.
    skip.next = true;
    edit(shadow, (state) =>
      state.apply(
        state.tr.insert(
          start(state) - 1,
          schema.node('paragraph', { id: 'a0000009' }, [schema.text('Missed.')]),
        ),
      ),
    );
    shadow.off('afterTransaction', listen);
    expect(answers).toEqual([false]);
    expect(guard.verify()).toBe(false);
    guard.destroy();
    shadow.destroy();
  });
});
