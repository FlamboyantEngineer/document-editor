// @vitest-environment node
import { createRoomProvider } from '@flamboyantengineer/collaboration-tools/client';
import {
  createMemoryPersistence,
  createRoomServer,
} from '@flamboyantengineer/collaboration-tools/server';
import { connectToServer } from '@flamboyantengineer/collaboration-tools/testing';
import * as Y from '@y/y';
import * as delta from 'lib0/delta';
import {
  Fragment,
  type Mark,
  type MarkType,
  type Node as ProseMirrorNode,
} from 'prosemirror-model';
import { type Command, EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { headlessEditor, readFixture, undoManagerOf } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import {
  caretAt,
  footnoteParts,
  footnoteState,
  note,
  paragraph,
  runCommand,
  text,
} from '../../test/footnote-fixtures.js';
import {
  blocksOf,
  positionOf,
  select as selectAt,
  suggest as suggestBy,
  suggestingState,
  typing,
} from '../../test/suggesting.js';
import { setTextblockType } from '../engine/block-type.js';
import { createBodySelection } from '../engine/body-selection.js';
import { assignElementIds, createElementIds } from '../engine/element-ids.js';
import { insertFootnote, listFootnotes } from '../engine/footnotes.js';
import { identifyOutput } from '../engine/script-output.js';
import {
  acceptAllSuggestions,
  decideSuggestions,
  listSuggestions,
  rejectAllSuggestions,
} from '../engine/suggestion-decisions.js';
import { decideWithPolicy, type SuggestionPolicy } from '../engine/suggestion-policy.js';
import { suggestTransaction } from '../engine/suggestions.js';
import { insertTable } from '../engine/tables.js';
import { createMemoryHost } from '../host/index.js';
import { type DocumentFile, readDocumentFile } from '../model/index.js';
import { FRAGMENT_RULES } from '../model/pagination/fragments.js';
import { createFigure } from '../model/schema/caption-content.js';
import { createRoomCommentStore } from './comment-store.js';
import {
  documentToYjs,
  readRoomDocument,
  updateRoomDocument,
  writeRoomDocument,
  yjsToDocument,
} from './convert.js';
import { nodeToDelta, readContent } from './delta.js';
import { diffNodes } from './diff.js';
import { checkDocumentChange } from './guard-content.js';
import { readGuardProposals } from './guard-proposals.js';
import { wholeValuesOf } from './guard-shape.js';
import { openRoomChangeGuard, type RoomChangeGuardOptions } from './room-change-guard.js';
import { readContentChange } from './room-change-walk.js';
import { ROOM_LAYOUT } from './room-layout.js';
import { createRoomScope } from './room-scope.js';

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
const permissions = { edit: false, suggest: true, comment: true, decide: false };

// Where a new entry goes in the first footnote area: at its end.
function footnoteAreaPos(state: EditorState): number {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.type.name === 'page_footnotes') at = pos + node.nodeSize - 1;
    return at < 0;
  });
  return at;
}

async function setup(
  options: {
    fields?: boolean;
    empty?: boolean;
    pending?: boolean;
    /** The pending suggestion is an agent's generated text. */
    generated?: boolean;
    granted?: typeof permissions;
    /** The room's content, and a change made to it before anyone joins. */
    seeded?: { file: DocumentFile; change?: (state: EditorState) => EditorState; raw?: boolean };
    authorOf?: RoomChangeGuardOptions['authorOf'];
    resolvePermissions?: RoomChangeGuardOptions['permissions'];
    /** How many merge refusals one connection may have before it is cut off. */
    conflicts?: number;
    /** The observer's actor, another writer than the provider's. */
    observerActor?: string;
  } = {},
) {
  const persistence = createMemoryPersistence();
  const events: { type: string }[] = [];
  const server = createRoomServer({
    storeDebounceMs: 0,
    host: {
      persistence,
      events: { emit: (event) => void events.push(event) },
      auth: {
        admit: ({ token }) =>
          Promise.resolve({
            ok: true,
            actor: { id: token || 'writer' },
            access: 'read-write',
            capabilities: ['suggest', 'comment'],
          }),
      },
      permissions: {
        rulesFor: () => ({
          // The guard checks itself after every change, so a test sees any drift at once.
          verifyEvery: 1,
          conflictLimit:
            options.conflicts === undefined
              ? undefined
              : { count: options.conflicts, windowMs: 60_000 },
          openGuard: (doc) =>
            openRoomChangeGuard(doc, {
              schema,
              permissions: (actor, capabilities) =>
                options.resolvePermissions?.(actor, capabilities) ?? options.granted ?? permissions,
              authorOf: options.authorOf,
              scopes: options.fields
                ? [
                    createRoomScope(doc),
                    createRoomScope(doc, 'first'),
                    createRoomScope(doc, 'second'),
                  ]
                : undefined,
            }),
        }),
      },
      seeds: {
        seed: async () => {
          if (options.empty) return null;
          const seed = new Y.Doc();
          Y.applyUpdate(seed, documentToYjs(options.seeded?.file ?? file('Original'), { schema }));
          if (options.seeded?.change) change(seed, options.seeded.change, options.seeded.raw);
          if (options.pending)
            change(seed, (state) => {
              let start = 0;
              state.doc.descendants((node, pos) => {
                if (node.isText) start = pos;
              });
              const { contributor } = schema.marks;
              const typed = options.generated
                ? state.tr.insert(start, schema.text('X', [generatedBy(contributor, 'agent-1')]))
                : state.tr.insertText('X', start);
              const proposal = suggestTransaction(typed, state, {
                author: options.generated ? 'agent-1' : 'owner',
                newId: () => 'b0000001',
              });
              if (!proposal) throw new Error('Unsupported proposal.');
              return state.apply(proposal);
            });
          if (options.fields)
            for (const key of ['first', 'second'])
              writeRoomDocument(seed, file(key), { schema, scope: createRoomScope(seed, key) });
          const comments = createRoomCommentStore({
            doc: seed,
            identity: createMemoryHost({ person: { id: 'owner', name: 'Owner' } }).identity,
            createId: () => 'entry',
          });
          await comments.create('guard', {
            id: 'foreign',
            quote: 'Original',
            suggestion: options.pending ? 'b0000001' : null,
            text: 'Owned discussion',
          });
          const update = Y.encodeStateAsUpdate(seed);
          seed.destroy();
          return update;
        },
      },
    },
  });
  const sockets = connectToServer(server);
  const doc = new Y.Doc();
  const provider = createRoomProvider({
    endpoint: 'ws://test/rooms',
    room: 'guard',
    doc,
    createSocket: sockets.createSocket,
  });
  await vi.waitFor(() => expect(provider.getState().synced).toBe(true));
  const observerDoc = new Y.Doc();
  const observer = createRoomProvider({
    endpoint: 'ws://test/rooms',
    room: 'guard',
    doc: observerDoc,
    createSocket: sockets.createSocket,
    getToken: () => options.observerActor ?? null,
  });
  await vi.waitFor(() => expect(observer.getState().synced).toBe(true));
  const handle = await server.openRoom('guard');
  const snapshots: Y.Doc[] = [];
  return {
    doc,
    provider,
    handle,
    server,
    persistence,
    observer,
    observerDoc,
    events,
    snapshot: () => {
      const copy = new Y.Doc();
      Y.applyUpdate(copy, handle.snapshot());
      snapshots.push(copy);
      return copy;
    },
    async close() {
      handle.release();
      provider.destroy();
      observer.destroy();
      observerDoc.destroy();
      await server.close();
      doc.destroy();
      for (const snapshot of snapshots) snapshot.destroy();
    },
  };
}

// The contributor mark of generated text: who it is credited to, and the agent's session.
const generatedBy = (type: MarkType | undefined, author: string) => {
  if (!type) throw new Error('The schema has no contributor mark.');
  return type.create({ dataAuthor: author, dataAiSession: 's1' });
};

// The contributor marks on a room's text, as author and session.
function creditsOf(doc: Y.Doc): (readonly [unknown, unknown])[] {
  const content = readContent(schema, doc.get('content'));
  const found: (readonly [unknown, unknown])[] = [];
  content?.descendants((node) => {
    for (const mark of node.marks)
      if (mark.type.name === 'contributor')
        found.push([mark.attrs.dataAuthor, mark.attrs.dataAiSession] as const);
  });
  return found;
}

// Sends a change as an editor does, its new elements given ids of their own, or `raw`, as only a
// writer bypassing the editor would.
function change(doc: Y.Doc, action: (state: EditorState) => EditorState, raw = false) {
  const held = readContent(schema, doc.get('content'));
  if (!held) throw new Error('Missing seeded content.');
  const next = action(EditorState.create({ doc: held }));
  const tr = next.tr;
  const sent = !raw && assignElementIds(tr, {}) ? tr.doc : next.doc;
  doc.get('content').applyDelta(diffNodes(held, sent) as never);
}

// A change written as lib0's diff of the two documents, which keeps text by its characters alone:
// a writer who moves a mark onto the equal text beside it keeps that text, as the editor never does.
function forgeChange(doc: Y.Doc, action: (state: EditorState) => EditorState) {
  const held = readContent(schema, doc.get('content'));
  if (!held) throw new Error('Missing seeded content.');
  const next = action(EditorState.create({ doc: held })).doc;
  doc.get('content').applyDelta(delta.diff(nodeToDelta(held), nodeToDelta(next)) as never);
}

describe('DOCE-COLLAB-7.2 authoritative document guard', () => {
  it('refuses raw text replacement before other readers or server persistence can observe it', async () => {
    const room = await setup();
    try {
      updateRoomDocument(room.doc, file('Unauthorized'), { schema });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
      expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(file('Original'));
      expect(await room.provider.whenStored()).toBe(false);
      expect(yjsToDocument(Y.encodeStateAsUpdate(room.observerDoc), { schema })).toEqual(
        file('Original'),
      );
      await room.server.flush();
      const stored = room.persistence.peek('guard');
      expect(stored && yjsToDocument(stored.update, { schema })).toEqual(file('Original'));
    } finally {
      await room.close();
    }
  });

  it('accepts attributed suggestions and their undo, while refusing an unauthorized decision', async () => {
    const room = await setup();
    try {
      const origin = {};
      const undo = new Y.UndoManager(room.doc.get('content'), {
        trackedOrigins: new Set([origin]),
        captureTimeout: 0,
      });
      room.doc.transact(
        () =>
          change(room.doc, (state) => {
            let pos = 0;
            state.doc.descendants((node, at) => {
              if (node.isText) pos = at + node.nodeSize;
            });
            const tr = suggestTransaction(state.tr.insertText(' proposed', pos), state, {
              author: 'writer',
              newId: () => 'suggestion',
            });
            if (!tr) throw new Error('Unsupported suggestion.');
            return state.apply(tr);
          }),
        origin,
      );
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBeNull();
      expect(yjsToDocument(room.handle.snapshot(), { schema })?.sections).not.toEqual(
        file('Original').sections,
      );
      undo.undo();
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBeNull();
      expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(file('Original'));
      undo.redo();
      await room.provider.whenStored();
      const pending = readContent(schema, room.doc.get('content'));
      expect(pending && listSuggestions(pending)).toHaveLength(1);
      change(room.doc, (state) => {
        const tr = state.tr;
        decideSuggestions(tr, 'accept');
        expect(
          checkDocumentChange({ before: state.doc, after: tr.doc, actor: 'writer', permissions }),
        ).toBe(false);
        return state.apply(tr);
      });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
      expect(yjsToDocument(room.handle.snapshot(), { schema })?.sections).not.toEqual(
        file('Original proposed').sections,
      );
      undo.destroy();
    } finally {
      await room.close();
    }
  });

  it('accepts owned discussion edits and rejects forged entry authorship', async () => {
    const room = await setup();
    try {
      const comments = createRoomCommentStore({
        doc: room.doc,
        identity: createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity,
        createId: () => 'entry',
      });
      await comments.create('guard', { id: 'thread', quote: 'Original', text: 'Discussion' });
      await room.provider.whenStored();
      await comments.edit?.('guard', { threadId: 'thread', entryId: 'entry', text: 'Edited' });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBeNull();
      room.doc.get('comments').setAttr(JSON.stringify(['entry', 'thread', 'entry']), {
        id: 'entry',
        author: 'other',
        text: 'Forged',
        createdAt: '2026-01-01',
      });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
      const stored = createRoomCommentStore({
        doc: room.snapshot(),
        identity: createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity,
      });
      const threads = await stored.list('guard');
      expect(
        threads.ok &&
          threads.value
            .find((thread) => thread.id === 'thread')
            ?.entries.find((entry) => entry.id === 'entry')?.text,
      ).toBe('Edited');
    } finally {
      await room.close();
    }
  });

  it('DOCE-COMMENTS-2.27 refuses naming an assistant or keeping meta without the host’s grant', async () => {
    const room = await setup();
    try {
      room.doc.get('comments').setAttr(JSON.stringify(['entry', 'foreign', 'mine']), {
        id: 'mine',
        author: 'writer',
        text: 'Reply',
        createdAt: '2026-01-02',
        agent: 'helper',
      });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
    } finally {
      await room.close();
    }
  });

  it('DOCE-COMMENTS-2.27 accepts the assistant and meta of a thread the host lets label, refusing malformed meta', async () => {
    const room = await setup({
      resolvePermissions: () => ({ ...permissions, labelAgents: true }),
    });
    try {
      const comments = createRoomCommentStore({
        doc: room.doc,
        identity: createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity,
        createId: () => 'entry',
      });
      await comments.create('guard', {
        id: 'thread',
        quote: 'Original',
        text: 'Discussion',
        agent: 'helper',
        meta: { review: 'pending' },
      });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBeNull();
      room.doc.get('comments').setAttr(JSON.stringify(['entry', 'thread', 'second']), {
        id: 'second',
        author: 'writer',
        text: 'More',
        createdAt: '2026-01-01',
        meta: 'not a record',
      });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
    } finally {
      await room.close();
    }
  });
});

const attackCases: readonly [string, (doc: Y.Doc) => void][] = [
  [
    'foreign thread tombstone',
    (doc) => doc.get('comments').setAttr(JSON.stringify(['removed', 'foreign']), true),
  ],
  [
    'foreign thread deletion',
    (doc) =>
      doc
        .get('comments')
        .setAttr(JSON.stringify(['removed', 'foreign']), { by: 'writer', at: '2026-01-01' }),
  ],
  [
    'foreign comment deletion',
    (doc) =>
      doc.get('comments').setAttr(JSON.stringify(['entry', 'foreign', 'entry']), {
        ...(doc.get('comments').getAttr(JSON.stringify(['entry', 'foreign', 'entry'])) as object),
        deletedBy: 'writer',
        deletedAt: '2026-01-01',
      }),
  ],
  [
    'comment taken out',
    (doc) => doc.get('comments').deleteAttr(JSON.stringify(['entry', 'foreign', 'entry'])),
  ],
  [
    'emptied foreign target',
    (doc) =>
      doc
        .get('comments')
        .setAttr(JSON.stringify(['target', 'foreign']), { value: null, at: '2026-01-01' }),
  ],
  [
    'foreign change',
    (doc) =>
      doc.get('comments').setAttr(JSON.stringify(['change', 'foreign']), {
        value: { kind: 'delete' },
        at: '2026-01-01',
      }),
  ],
  [
    'foreign reaction identity',
    (doc) =>
      doc
        .get('comments')
        .setAttr(JSON.stringify(['reaction', 'foreign', 'entry', 'like', 'owner']), true),
  ],
  [
    'forged decision',
    (doc) =>
      doc.get('comments').setAttr(JSON.stringify(['decision', 'foreign']), {
        decision: 'accept',
        suggestion: 'suggestion',
        by: 'writer',
        at: '2026-01-01',
      }),
  ],
  [
    'dangling entry',
    (doc) =>
      doc.get('comments').setAttr(JSON.stringify(['entry', 'missing', 'dangling']), {
        author: 'writer',
        text: 'Dangling',
        createdAt: '2026-01-01',
      }),
  ],
  [
    'foreign entry deletion',
    (doc) => doc.get('comments').deleteAttr(JSON.stringify(['entry', 'foreign', 'entry'])),
  ],
  [
    'foreign entry attribution',
    (doc) =>
      doc.get('comments').setAttr(JSON.stringify(['entry', 'foreign', 'entry']), {
        author: 'writer',
        text: 'Forged',
        createdAt: '2026-01-01',
      }),
  ],
  [
    'unkeyed foreign insertion',
    (doc) =>
      change(doc, (state) => {
        let start = 0;
        state.doc.descendants((node, pos) => {
          if (node.isText) start = pos;
        });
        const insertion = state.schema.marks.insertion;
        if (!insertion) throw new Error('Missing insertion.');
        return state.apply(
          state.tr.addMark(start, start + 3, insertion.create({ dataAuthor: 'other' })),
        );
      }),
  ],
  ['hidden comments sequence', (doc) => doc.get('comments').insert(0, 'Hidden')],
  ['hidden metadata sequence', (doc) => doc.get('meta').insert(0, 'Hidden')],
  [
    'unknown content attribute',
    (doc) => doc.get('content').setAttr('hidden', { arbitrary: 'data' }),
  ],
  ['unconfigured root', (doc) => doc.get('other').setAttr('value', 'Unvalidated')],
];

it.each(attackCases)(
  'DOCE-COLLAB-7.2 refuses raw %s before authoritative discussion changes',
  async (_name, attack) => {
    const room = await setup();
    try {
      const identity = createMemoryHost({ person: { id: 'owner', name: 'Owner' } }).identity;
      const source = createRoomCommentStore({
        doc: room.snapshot(),
        identity,
        createId: () => 'entry',
      });
      const before = await source.list('guard');
      attack(room.doc);
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
      const current = createRoomCommentStore({ doc: room.snapshot(), identity });
      expect(await current.list('guard')).toEqual(before);
      expect(room.snapshot().get('other').getAttr('value')).toBeUndefined();
    } finally {
      await room.close();
    }
  },
);

it('DOCE-COLLAB-7.2 permits an owned thread deletion, which keeps the thread and its replies', async () => {
  const room = await setup();
  try {
    const comments = createRoomCommentStore({
      doc: room.doc,
      identity: createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity,
      createId: () => 'mine',
    });
    await comments.create('guard', { id: 'mine', quote: 'Original', text: 'Discussion' });
    await room.provider.whenStored();
    room.handle.transact({ actor: { id: 'owner' }, capabilities: ['comment'] }, (doc) => {
      const store = createRoomCommentStore({
        doc,
        identity: createMemoryHost({ person: { id: 'owner', name: 'Owner' } }).identity,
        createId: () => 'reply',
      });
      void store.reply('guard', { threadId: 'mine', text: 'Reply' });
    });
    await vi.waitFor(() =>
      expect(
        room.doc.get('comments').getAttr(JSON.stringify(['entry', 'mine', 'reply'])),
      ).toBeDefined(),
    );
    await comments.remove('guard', 'mine');
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBeNull();
    const remaining = await createRoomCommentStore({
      doc: room.snapshot(),
      identity: createMemoryHost().identity,
    }).list('guard');
    const deleted = remaining.ok ? remaining.value.find((thread) => thread.id === 'mine') : null;
    expect(deleted).toMatchObject({ state: 'deleted', deletedBy: 'writer' });
    expect(deleted?.entries.map((entry) => entry.text)).toEqual(['Discussion', 'Reply']);
  } finally {
    await room.close();
  }
});

it('DOCE-COLLAB-7.1 shares two independently editable fields over one real room provider', async () => {
  const room = await setup({
    fields: true,
    granted: { edit: true, suggest: true, comment: true, decide: true },
  });
  const first = createRoomScope(room.doc, 'first');
  const second = createRoomScope(room.doc, 'second');
  const a = headlessEditor(readFixture(file('first')), { doc: room.doc, scope: first });
  const b = headlessEditor(readFixture(file('second')), { doc: room.doc, scope: second });
  const undo = undoManagerOf(a);
  try {
    const end = (editor: typeof a) => {
      let found = 0;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText) found = pos + node.nodeSize;
      });
      return found;
    };
    a.dispatch(a.state.tr.insertText(' A', end(a)));
    b.dispatch(b.state.tr.insertText(' B', end(b)));
    await room.provider.whenStored();
    expect(
      readRoomDocument(room.observerDoc, {
        schema,
        scope: createRoomScope(room.observerDoc, 'first'),
      }),
    ).toEqual(file('first A'));
    expect(
      readRoomDocument(room.observerDoc, {
        schema,
        scope: createRoomScope(room.observerDoc, 'second'),
      }),
    ).toEqual(file('second B'));
    undo.undo();
    await room.provider.whenStored();
    expect(
      readRoomDocument(room.observerDoc, {
        schema,
        scope: createRoomScope(room.observerDoc, 'first'),
      }),
    ).toEqual(file('first'));
    const identity = createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity;
    await createRoomCommentStore({ doc: room.doc, scope: first, identity }).create('first', {
      id: 'discussion',
      quote: 'first',
      text: 'Field discussion',
    });
    await room.provider.whenStored();
    expect(
      await createRoomCommentStore({
        doc: room.observerDoc,
        scope: createRoomScope(room.observerDoc, 'second'),
        identity,
      }).list('second'),
    ).toEqual({ ok: true, value: [] });
    a.destroy();
    b.dispatch(b.state.tr.insertText('!', end(b)));
    await room.provider.whenStored();
    expect(
      readRoomDocument(room.observerDoc, {
        schema,
        scope: createRoomScope(room.observerDoc, 'second'),
      }),
    ).toEqual(file('second B!'));
    expect(room.provider.getState().refusal).toBeNull();
  } finally {
    undo.destroy();
    a.destroy();
    b.destroy();
    await room.close();
  }
});

it('DOCE-COLLAB-7.2 accepts an authorized first document in an empty room', async () => {
  const room = await setup({
    empty: true,
    granted: { edit: true, suggest: false, comment: false, decide: false },
  });
  try {
    updateRoomDocument(room.doc, file('First document'), { schema });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBeNull();
    expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(file('First document'));
  } finally {
    await room.close();
  }
});

// Inserts a figure, as raw shared content, after the room's first block.
function insertRawFigure(doc: Y.Doc, attrs: Record<string, unknown>) {
  const below = (type: Y.Type, index: number) => type.get(index) as Y.Type;
  const blocks = below(below(below(doc.get('content'), 0), 0), 1);
  const caption = delta.create('figure_caption').done();
  const figure = delta.create('figure').setAttrs(attrs).insert([caption]).done();
  blocks.applyDelta(delta.create().retain(1).insert([figure]).done() as never);
}

it('DOCE-COLLAB-7.2 DOCE-SCHEMA-3.14 refuses a figure without a size even from a direct editor', async () => {
  const granted = { edit: true, suggest: true, comment: true, decide: true };
  const sized = await setup({ granted });
  try {
    insertRawFigure(sized.doc, { src: 'a.png', width: 4, height: 3, dataId: 'f0000001' });
    await sized.provider.whenStored();
    expect(sized.provider.getState().refusal).toBeNull();
  } finally {
    await sized.close();
  }
  const unsized = await setup({ granted });
  try {
    const before = readContent(schema, unsized.snapshot().get('content'))?.toJSON();
    insertRawFigure(unsized.doc, { src: 'a.png', dataId: 'f0000001' });
    await unsized.provider.whenStored();
    expect(unsized.provider.getState().refusal).toBe('unauthorized-write');
    expect(readContent(schema, unsized.snapshot().get('content'))?.toJSON()).toEqual(before);
  } finally {
    await unsized.close();
  }
});

it('DOCE-COLLAB-7.2 rejects unkeyed foreign attribution even for a direct editor', async () => {
  const room = await setup({
    granted: { edit: true, suggest: true, comment: true, decide: false },
  });
  try {
    change(room.doc, (state) => {
      let start = 0;
      state.doc.descendants((node, pos) => {
        if (node.isText) start = pos;
      });
      const mark = state.schema.marks.insertion;
      if (!mark) throw new Error('Missing insertion.');
      return state.apply(state.tr.addMark(start, start + 3, mark.create({ dataAuthor: 'other' })));
    });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBe('unauthorized-write');
    expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(file('Original'));
  } finally {
    await room.close();
  }
});

it('DOCE-COLLAB-7.2 refuses raw relocation of another authenticated author proposal', async () => {
  const room = await setup();
  try {
    expect(
      room.handle.transact({ actor: { id: 'owner' }, capabilities: ['suggest'] }, (doc) =>
        change(doc, (state) => {
          let start = 0;
          state.doc.descendants((node, pos) => {
            if (node.isText) start = pos;
          });
          const proposal = suggestTransaction(state.tr.insertText('X', start), state, {
            author: 'owner',
            newId: () => 'b0000001',
          });
          if (!proposal) throw new Error('Unsupported proposal.');
          return state.apply(proposal);
        }),
      ),
    ).toBe(true);
    await vi.waitFor(() => {
      const held = readContent(schema, room.doc.get('content'));
      expect(held && listSuggestions(held)).toHaveLength(1);
    });
    const before = yjsToDocument(room.handle.snapshot(), { schema });
    change(room.doc, (state) => {
      let at = 0;
      state.doc.descendants((node, pos) => {
        if (node.isText && node.text === 'X') at = pos;
      });
      const mark = state.doc.nodeAt(at)?.marks.find((each) => each.type.name === 'insertion');
      if (!mark) throw new Error('Missing proposal.');
      return state.apply(
        state.tr
          .delete(at, at + 1)
          .insertText('X', at + 1)
          .addMark(at + 1, at + 2, mark),
      );
    });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBe('unauthorized-write');
    expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(before);
  } finally {
    await room.close();
  }
});

it.each([
  { author: 'other', suggest: true },
  { author: 'writer', suggest: false },
])(
  'DOCE-COLLAB-7.2 validates first-document proposal attribution and independent permission: %j',
  async ({ author, suggest }) => {
    const room = await setup({
      empty: true,
      granted: { edit: true, suggest, comment: false, decide: false },
    });
    try {
      const state = EditorState.create({ doc: readFixture(file('First')) });
      let start = 0;
      state.doc.descendants((node, pos) => {
        if (node.isText) start = pos;
      });
      const insertion = state.schema.marks.insertion;
      if (!insertion) throw new Error('Missing insertion.');
      const marked = state.tr.addMark(
        start,
        start + 3,
        insertion.create({ dataId: 'b0000001', dataAuthor: author }),
      ).doc;
      room.doc.get('content').applyDelta(nodeToDelta(marked) as never);
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
      expect(yjsToDocument(room.handle.snapshot(), { schema })).toBeNull();
    } finally {
      await room.close();
    }
  },
);

it('DOCE-COLLAB-7.2 keeps edit and suggest independent in a populated room', async () => {
  const room = await setup({
    granted: { edit: true, suggest: false, comment: false, decide: false },
  });
  try {
    updateRoomDocument(room.doc, file('Direct update'), { schema });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBeNull();
    change(room.doc, (state) => {
      let start = 0;
      state.doc.descendants((node, pos) => {
        if (node.isText) start = pos;
      });
      const proposal = suggestTransaction(state.tr.insertText('Own ', start), state, {
        author: 'writer',
        newId: () => 'c0000001',
      });
      if (!proposal) throw new Error('Unsupported proposal.');
      return state.apply(proposal);
    });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBe('unauthorized-write');
    expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(file('Direct update'));
  } finally {
    await room.close();
  }
});

it('DOCE-COLLAB-7.2 permits an explicit decision without edit or suggest', async () => {
  const room = await setup({
    pending: true,
    granted: { edit: false, suggest: false, comment: false, decide: true },
  });
  try {
    change(room.doc, (state) => {
      const tr = state.tr;
      decideSuggestions(tr, 'accept');
      return state.apply(tr);
    });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBeNull();
    const discussions = createRoomCommentStore({
      doc: room.doc,
      identity: createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity,
    });
    await discussions.decide?.('guard', {
      threadId: 'foreign',
      suggestion: 'b0000001',
      decision: 'accept',
    });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBeNull();
    const content = readContent(schema, room.snapshot().get('content'));
    expect(content && listSuggestions(content)).toEqual([]);
    expect(content?.textBetween(0, content.content.size)).toBe('XOriginal');
  } finally {
    await room.close();
  }
});

describe('DOCE-SUGGESTIONS-2.7 credit for accepted generated text', () => {
  const decider = { edit: false, suggest: false, comment: false, decide: true };
  // Accepts every suggestion in the room as the guarded writer, crediting what they accept to
  // `credited`, and says whether the room took it.
  async function accept(
    granted: typeof permissions,
    options: { generated: boolean; credited: string },
  ) {
    const room = await setup({ pending: true, generated: options.generated, granted });
    try {
      change(room.doc, (state) => {
        const tr = state.tr;
        decideSuggestions(tr, 'accept', { decider: options.credited });
        return state.apply(tr);
      });
      await room.provider.whenStored();
      const refused = room.provider.getState().refusal !== null;
      return { refused, credits: creditsOf(room.snapshot()) };
    } finally {
      await room.close();
    }
  }

  it('lets a writer who may decide take generated text as their own, still marked generated', async () => {
    const taken = await accept(decider, { generated: true, credited: 'writer' });
    expect(taken.refused).toBe(false);
    expect(taken.credits).toEqual([['writer', 's1']]);
  });

  it('refuses crediting generated text to anyone but the writer who accepts it', async () => {
    const taken = await accept(decider, { generated: true, credited: 'someone-else' });
    expect(taken.refused).toBe(true);
    expect(taken.credits).toEqual([['agent-1', 's1']]);
  });

  it('keeps a person’s accepted suggestion theirs, refusing a decider who would take it', async () => {
    expect((await accept(decider, { generated: false, credited: 'writer' })).credits).toEqual([
      ['owner', null],
    ]);
    const room = await setup({ pending: true, granted: decider });
    try {
      change(room.doc, (state) => {
        const tr = state.tr;
        const [suggested] = listSuggestions(state.doc);
        if (!suggested) throw new Error('The room should hold a suggestion.');
        decideSuggestions(tr, 'accept');
        const credit = generatedBy(schema.marks.contributor, 'writer');
        tr.addMark(suggested.from, suggested.to, credit);
        return state.apply(tr);
      });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
    } finally {
      await room.close();
    }
  });

  it('refuses a writer who may only suggest accepting generated text, credit or none', async () => {
    const taken = await accept(permissions, { generated: true, credited: 'writer' });
    expect(taken.refused).toBe(true);
    expect(taken.credits).toEqual([['agent-1', 's1']]);
  });

  // Accepts the room's generated suggestion as a decider, then gives its text the contributor
  // `credit` returns (none takes the mark off), and says whether the room refused it.
  async function acceptRecredited(credit: (contributor: MarkType) => Mark | null) {
    const room = await setup({ pending: true, generated: true, granted: decider });
    try {
      change(room.doc, (state) => {
        const tr = state.tr;
        const [suggested] = listSuggestions(state.doc);
        const { contributor } = schema.marks;
        if (!suggested || !contributor) throw new Error('The room should hold a suggestion.');
        decideSuggestions(tr, 'accept');
        tr.removeMark(suggested.from, suggested.to, contributor);
        const mark = credit(contributor);
        if (mark) tr.addMark(suggested.from, suggested.to, mark);
        return state.apply(tr);
      });
      await room.provider.whenStored();
      return room.provider.getState().refusal !== null;
    } finally {
      await room.close();
    }
  }

  it('refuses a decider who takes generated text without its session', async () => {
    expect(await acceptRecredited((type) => type.create({ dataAuthor: 'writer' }))).toBe(true);
  });

  it('refuses a decider who takes the contributor off generated text they accept', async () => {
    expect(await acceptRecredited(() => null)).toBe(true);
  });
});

it('DOCE-COLLAB-7.2 validates protected proposals when raw removal empties content', async () => {
  const room = await setup({
    pending: true,
    granted: { edit: true, suggest: false, comment: false, decide: false },
  });
  try {
    const before = yjsToDocument(room.handle.snapshot(), { schema });
    const content = room.doc.get('content');
    content.delete(0, content.length);
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBe('unauthorized-write');
    expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(before);
  } finally {
    await room.close();
  }
});

it('DOCE-COLLAB-7.2 refuses inserted foreign attribution hidden behind an own proposal ID', async () => {
  const room = await setup();
  try {
    change(room.doc, (state) => {
      let start = 0;
      state.doc.descendants((node, pos) => {
        if (node.isText) start = pos;
      });
      const insertion = state.schema.marks.insertion;
      if (!insertion) throw new Error('Missing insertion.');
      const own = insertion.create({ dataId: 'b0000001', dataAuthor: 'writer' });
      const foreign = insertion.create({ dataId: 'b0000001', dataAuthor: 'other' });
      const tr = state.tr
        .insertText('AB', start)
        .addMark(start, start + 1, own)
        .addMark(start + 1, start + 2, foreign);
      return state.apply(tr);
    });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBe('unauthorized-write');
    expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(file('Original'));
  } finally {
    await room.close();
  }
});

it('DOCE-COLLAB-7.2 uses trusted suggestion author mapping without changing discussion ownership', async () => {
  const room = await setup({ authorOf: (actor) => `person:${actor.id}` });
  try {
    change(room.doc, (state) => {
      let start = 0;
      state.doc.descendants((node, pos) => {
        if (node.isText) start = pos;
      });
      const tr = suggestTransaction(state.tr.insertText('Mapped ', start), state, {
        author: 'person:writer',
        newId: () => 'b0000001',
      });
      if (!tr) throw new Error('Unsupported proposal.');
      return state.apply(tr);
    });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBeNull();
    const store = createRoomCommentStore({
      doc: room.doc,
      identity: createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity,
      createId: () => 'mapped-entry',
    });
    await store.create('guard', { id: 'mapped-thread', quote: 'Original', text: 'Owned' });
    await room.provider.whenStored();
    const key = JSON.stringify(['entry', 'mapped-thread', 'mapped-entry']);
    const entry = room.doc.get('comments').getAttr(key) as Record<string, unknown>;
    expect(entry.author).toBe('writer');
    room.doc.get('comments').setAttr(key, { ...entry, author: 'person:writer' });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBe('unauthorized-write');
  } finally {
    await room.close();
  }
});

it('DOCE-COLLAB-7.2 null author mapping denies authoring without actor-id fallback', async () => {
  const room = await setup({
    authorOf: () => null,
    granted: { edit: true, suggest: true, comment: true, decide: true },
  });
  try {
    change(room.doc, (state) => {
      let start = 0;
      state.doc.descendants((node, pos) => {
        if (node.isText) start = pos;
      });
      const tr = suggestTransaction(state.tr.insertText('Denied ', start), state, {
        author: 'writer',
        newId: () => 'b0000001',
      });
      if (!tr) throw new Error('Unsupported proposal.');
      return state.apply(tr);
    });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBe('unauthorized-write');
  } finally {
    await room.close();
  }
});

it('DOCE-COLLAB-7.2 null author mapping keeps explicit decisions and actor-owned discussions available', async () => {
  const room = await setup({
    pending: true,
    authorOf: () => null,
    granted: { edit: false, suggest: false, comment: true, decide: true },
  });
  try {
    change(room.doc, (state) => {
      const tr = state.tr;
      decideSuggestions(tr, 'accept');
      return state.apply(tr);
    });
    const store = createRoomCommentStore({
      doc: room.doc,
      identity: createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity,
    });
    await store.create('guard', { id: 'actor-thread', quote: 'Original', text: 'Allowed' });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBeNull();
    const threads = await store.list('guard');
    expect(threads.ok && threads.value.find((thread) => thread.id === 'actor-thread')?.author).toBe(
      'writer',
    );
  } finally {
    await room.close();
  }
});

it('DOCE-COLLAB-7.2 privileged attributed restore preserves foreign proposals without granting clients the exception', async () => {
  const resolvePermissions: RoomChangeGuardOptions['permissions'] = (_actor, held) => ({
    edit: held.has('edit'),
    suggest: held.has('suggest'),
    comment: held.has('comment'),
    decide: held.has('decide'),
    manageProposals: held.has('manage-proposals'),
  });
  const room = await setup({ resolvePermissions });
  try {
    const restored = room.handle.transact(
      {
        actor: { id: 'restore-service' },
        capabilities: ['edit', 'suggest', 'decide', 'manage-proposals'],
      },
      (doc) =>
        change(doc, (state) => {
          let start = 0;
          state.doc.descendants((node, pos) => {
            if (node.isText) start = pos;
          });
          const tr = suggestTransaction(state.tr.insertText('Restored ', start), state, {
            author: 'historical-author',
            newId: () => 'b0000001',
          });
          if (!tr) throw new Error('Unsupported proposal.');
          return state.apply(tr);
        }),
    );
    expect(restored).toBe(true);
    await vi.waitFor(() => {
      const held = readContent(schema, room.doc.get('content'));
      expect(held && listSuggestions(held)[0]?.author).toBe('historical-author');
    });
    change(room.doc, (state) => {
      let end = 0;
      state.doc.descendants((node, pos) => {
        if (node.isText) end = pos + node.nodeSize;
      });
      const tr = suggestTransaction(state.tr.insertText(' Spoofed', end), state, {
        author: 'another-author',
        newId: () => 'c0000001',
      });
      if (!tr) throw new Error('Unsupported proposal.');
      return state.apply(tr);
    });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBe('unauthorized-write');
    const held = readContent(schema, room.snapshot().get('content'));
    expect(held && listSuggestions(held).map((each) => each.author)).toEqual(['historical-author']);
  } finally {
    await room.close();
  }
});

it('DOCE-COLLAB-7.2 refuses a foreign block-format author hidden behind an own proposal ID', async () => {
  const room = await setup({
    granted: { edit: true, suggest: true, comment: true, decide: false },
  });
  try {
    const base = file('Original');
    updateRoomDocument(
      room.doc,
      {
        ...base,
        sections: base.sections.map((section) => ({
          ...section,
          content: [
            ...section.content,
            {
              type: 'paragraph',
              attrs: { id: 'a0000002' },
              content: [{ type: 'text', text: 'Second' }],
            },
          ],
        })),
      },
      { schema },
    );
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBeNull();
    change(room.doc, (state) => {
      const positions: number[] = [];
      state.doc.descendants((node, pos) => {
        if (node.type.name === 'paragraph') positions.push(pos);
      });
      const first = positions[0];
      const second = positions[1];
      if (first === undefined || second === undefined) throw new Error('Missing paragraphs.');
      const tr = state.tr
        .setNodeAttribute(first, 'suggestionFormat', {
          id: 'b0000001',
          author: 'writer',
          type: 'paragraph',
          attrs: {},
        })
        .setNodeAttribute(second, 'suggestionFormat', {
          id: 'b0000001',
          author: 'other',
          type: 'paragraph',
          attrs: {},
        });
      return state.apply(tr);
    });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBe('unauthorized-write');
  } finally {
    await room.close();
  }
});

it('DOCE-COMMENTS-2.30 refuses deleting a reply that is not the last left, and keeps a deleted one', async () => {
  const room = await setup();
  try {
    let ids = 0;
    const comments = createRoomCommentStore({
      doc: room.doc,
      identity: createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity,
      createId: () => `c${String((ids += 1))}`,
    });
    await comments.create('guard', { id: 'mine', quote: 'Original', text: 'Discussion' });
    await comments.reply('guard', { threadId: 'mine', text: 'First' });
    await comments.reply('guard', { threadId: 'mine', text: 'Second' });
    await room.provider.whenStored();
    const name = JSON.stringify(['entry', 'mine', 'c2']);
    const first = room.doc.get('comments').getAttr(name) as object;
    room.doc
      .get('comments')
      .setAttr(name, { ...first, deletedBy: 'writer', deletedAt: '2026-01-02' });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBe('unauthorized-write');
  } finally {
    await room.close();
  }
});

it('DOCE-COMMENTS-2.31 lets a moderator delete another person’s comment, kept as a record', async () => {
  const room = await setup({
    resolvePermissions: () => ({ ...permissions, manageComments: true }),
  });
  try {
    const comments = createRoomCommentStore({
      doc: room.doc,
      identity: createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity,
      moderates: true,
    });
    await expect(
      comments.removeEntry?.('guard', { threadId: 'foreign', entryId: 'entry' }),
    ).resolves.toMatchObject({ ok: true });
    await comments.remove('guard', 'foreign');
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBeNull();
    const stored = await createRoomCommentStore({
      doc: room.snapshot(),
      identity: createMemoryHost().identity,
    }).list('guard');
    const thread = stored.ok ? stored.value.find((each) => each.id === 'foreign') : null;
    expect(thread).toMatchObject({ state: 'deleted', deletedBy: 'writer' });
    expect(thread?.entries[0]).toMatchObject({ text: 'Owned discussion', deletedBy: 'writer' });
  } finally {
    await room.close();
  }
});

it('DOCE-COMMENTS-2.30 accepts deleting the last reply left, kept with its text', async () => {
  const room = await setup();
  try {
    let ids = 0;
    const comments = createRoomCommentStore({
      doc: room.doc,
      identity: createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity,
      createId: () => `c${String((ids += 1))}`,
    });
    await comments.create('guard', { id: 'mine', quote: 'Original', text: 'Discussion' });
    await comments.reply('guard', { threadId: 'mine', text: 'First' });
    await comments.react?.('guard', {
      threadId: 'mine',
      entryId: 'c2',
      emoji: 'ok',
      reacted: true,
    });
    await comments.removeEntry?.('guard', { threadId: 'mine', entryId: 'c2' });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBeNull();
    const stored = await createRoomCommentStore({
      doc: room.snapshot(),
      identity: createMemoryHost().identity,
    }).list('guard');
    const thread = stored.ok ? stored.value.find((each) => each.id === 'mine') : null;
    expect(thread?.entries[1]).toMatchObject({ text: 'First', deletedBy: 'writer' });
    expect(thread?.entries[1]?.reactions).toBeUndefined();
  } finally {
    await room.close();
  }
});

it('DOCE-COMMENTS-2.32 refuses taking another person’s reaction from a comment deleted before', async () => {
  const room = await setup();
  try {
    let ids = 0;
    const comments = createRoomCommentStore({
      doc: room.doc,
      identity: createMemoryHost({ person: { id: 'writer', name: 'Writer' } }).identity,
      createId: () => `c${String((ids += 1))}`,
    });
    await comments.create('guard', { id: 'mine', quote: 'Original', text: 'Discussion' });
    await comments.reply('guard', { threadId: 'mine', text: 'First' });
    await room.provider.whenStored();
    const reaction = JSON.stringify(['reaction', 'mine', 'c2', 'ok', 'owner']);
    room.handle.transact({ actor: { id: 'owner' }, capabilities: ['comment'] }, (doc) => {
      doc.get('comments').setAttr(reaction, true);
    });
    await vi.waitFor(() => expect(room.doc.get('comments').getAttr(reaction)).toBe(true));
    const name = JSON.stringify(['entry', 'mine', 'c2']);
    // Deleted without its reactions, as another editor might, then the reaction taken later.
    room.doc.get('comments').setAttr(name, {
      ...(room.doc.get('comments').getAttr(name) as object),
      deletedBy: 'writer',
      deletedAt: '2026-01-02',
    });
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBeNull();
    room.doc.get('comments').deleteAttr(reaction);
    await room.provider.whenStored();
    expect(room.provider.getState().refusal).toBe('unauthorized-write');
  } finally {
    await room.close();
  }
});

describe('DOCE-COLLAB-6.6 DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.5 a suggested footnote in a guarded room', () => {
  const suggestOnly = { edit: false, suggest: true, comment: true, decide: false };
  const decider = { edit: false, suggest: true, comment: true, decide: true };
  const start = () =>
    caretAt(footnoteState([paragraph(text('Before after.'), note('n1', 'Old'))]), 'after', -1);
  // Runs a command as the writer suggesting it.
  const suggestAs = (state: EditorState, command: Command, author = 'writer') => {
    let next = state;
    command(state, (tr) => {
      const id = author === 'writer' ? 's0000001' : 's0000002';
      const rewritten = suggestTransaction(tr, state, { author, newId: () => id });
      if (!rewritten) throw new Error('The change was not suggested.');
      next = state.apply(rewritten);
    });
    return next;
  };
  const typeText: (value: string) => Command = (value) => (state, dispatch) => {
    dispatch?.(state.tr.insertText(value));
    return true;
  };
  const allowed = (
    before: EditorState,
    after: { doc: EditorState['doc'] },
    actor: string,
    granted = suggestOnly,
  ) => checkDocumentChange({ before: before.doc, after: after.doc, actor, permissions: granted });
  const suggested = () => suggestAs(start(), insertFootnote({ newId: () => 'n0' }));

  it('admits a footnote suggested in a caption before another, numbered in reading order', () => {
    const before = caretAt(
      footnoteState([
        {
          type: 'figure',
          attrs: { src: 'https://example.com/a.png', width: 40, height: 30 },
          content: [{ type: 'caption', content: [text('Board')] }],
        },
        paragraph(text('Before after.'), note('n1', 'Old')),
      ]),
      'Board',
      5,
    );
    const after = suggestAs(before, insertFootnote({ newId: () => 'n0' }));
    expect(footnoteParts(after, 'number').filter((part) => part.startsWith('marker:'))).toEqual([
      'marker:1',
      'marker:2',
    ]);
    expect(allowed(before, after, 'writer')).toBe(true);
    expect(allowed(before, after, 'other')).toBe(false);
  });

  it('admits a writer’s own suggested footnote, its entry and the text suggested in it, and its withdrawal', () => {
    const before = start();
    const inserted = suggested();
    expect(allowed(before, inserted, 'writer')).toBe(true);
    const typed = suggestAs(inserted, typeText('New'));
    expect(allowed(inserted, typed, 'writer')).toBe(true);
    const withdrawn = runCommand(typed, rejectAllSuggestions);
    expect(footnoteParts(withdrawn)).toEqual(['marker:n1', 'entry:n1:Old']);
    expect(allowed(typed, withdrawn, 'writer')).toBe(true);
  });

  it('refuses a footnote inserted without the suggestion mark, or under another writer’s id', () => {
    const before = start();
    const plain = runCommand(before, insertFootnote({ newId: () => 'n0' }));
    expect(allowed(before, plain, 'writer')).toBe(false);
    const forged = suggestAs(before, insertFootnote({ newId: () => 'n0' }), 'owner');
    expect(allowed(before, forged, 'writer')).toBe(false);
  });

  it('refuses text written in a suggested footnote’s entry without suggesting it, by its writer or another', () => {
    const inserted = suggested();
    const written = inserted.apply(inserted.tr.insertText('Unmarked'));
    expect(allowed(inserted, written, 'writer')).toBe(false);
    const other = suggestAs(inserted, typeText('Mine'), 'mallory');
    expect(allowed(inserted, other, 'mallory')).toBe(true);
    expect(allowed(inserted, inserted.apply(inserted.tr.insertText('X')), 'mallory')).toBe(false);
  });

  it('refuses an entry with no suggested marker, a second entry for a footnote, and an entry taken without its marker', () => {
    const before = start();
    const area = footnoteAreaPos(before);
    const entryType = schema.nodes.footnote_entry;
    if (!entryType) throw new Error('No footnote entries.');
    const entry = (id: string) => entryType.create({ footnoteId: id });
    // Built as transactions and not applied, so the footnote plugin does not repair them.
    expect(allowed(before, before.tr.insert(area, entry('orphan')), 'writer')).toBe(false);
    expect(allowed(before, before.tr.insert(area, entry('n1')), 'writer')).toBe(false);
    const inserted = suggested();
    const twice = inserted.tr.insert(footnoteAreaPos(inserted), entry('n0'));
    expect(allowed(inserted, twice, 'writer')).toBe(false);
    const entryAt = listFootnotes(inserted.doc).get('n0')?.entry ?? 0;
    const node = inserted.doc.nodeAt(entryAt);
    const taken = inserted.tr.delete(entryAt, entryAt + (node?.nodeSize ?? 0));
    expect(allowed(inserted, taken, 'writer')).toBe(false);
  });

  it('refuses a change to any footnote attribute without edit rights, the writer’s own suggested footnote too', () => {
    const before = start();
    const markerAt = listFootnotes(before.doc).get('n1')?.marker ?? 0;
    const renamed = before.tr.setNodeAttribute(markerAt, 'footnoteId', 'n7');
    expect(allowed(before, renamed, 'writer')).toBe(false);
    const inserted = suggested();
    expect(allowed(before, inserted, 'writer')).toBe(true);
    const entryAt = listFootnotes(inserted.doc).get('n1')?.entry ?? 0;
    const entry = inserted.tr.setNodeAttribute(entryAt, 'footnoteId', 'n7');
    expect(allowed(before, { doc: entry.doc }, 'writer')).toBe(false);
    const ownAt = listFootnotes(inserted.doc).get('n0')?.marker ?? 0;
    const own = inserted.tr.setNodeAttribute(ownAt, 'footnoteId', 'n5');
    expect(allowed(before, { doc: own.doc }, 'writer')).toBe(false);
    // A footnote's number is no attribute of the schema: setting one changes nothing.
    expect(before.tr.setNodeAttribute(markerAt, 'footnoteNumber', 7).doc.eq(before.doc)).toBe(true);
  });

  it('lets only a writer who decides reject another writer’s suggested footnote', () => {
    const inserted = suggested();
    const rejected = runCommand(inserted, rejectAllSuggestions);
    expect(allowed(inserted, rejected, 'mallory')).toBe(false);
    expect(allowed(inserted, rejected, 'mallory', decider)).toBe(true);
    const accepted = runCommand(inserted, acceptAllSuggestions);
    expect(allowed(inserted, accepted, 'mallory')).toBe(false);
    expect(allowed(inserted, accepted, 'mallory', decider)).toBe(true);
  });
});

describe('DOCE-COLLAB-7.2 DOCE-EMBEDS-1.4 an inline embed in a guarded room', () => {
  const suggestOnly = { edit: false, suggest: true, comment: true, decide: false };
  const editor = { edit: true, suggest: true, comment: true, decide: false };
  const embed = (attrs: Record<string, unknown> = {}) => ({
    type: 'embed_inline',
    attrs: {
      id: 'e0000001',
      kind: 'cell',
      source: 'book!B2',
      snapshot: 'r1',
      text: '42',
      ...attrs,
    },
  });
  const stateOf = (content: DocumentFile['sections'][number]['content']) =>
    EditorState.create({
      doc: readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, schema).doc,
    });
  const holding = () =>
    stateOf([{ type: 'paragraph', attrs: { id: 'a0000001' }, content: [text('Total '), embed()] }]);
  const plain = () =>
    stateOf([{ type: 'paragraph', attrs: { id: 'a0000001' }, content: [text('Total ')] }]);
  const embedAt = (state: EditorState) => {
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'embed_inline') at = pos;
      return at < 0;
    });
    return at;
  };
  const endOf = (state: EditorState) => {
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === 'paragraph') at = pos + node.nodeSize - 1;
      return at < 0;
    });
    return at;
  };
  const created = () => {
    const type = schema.nodes.embed_inline;
    if (!type) throw new Error('No inline embeds.');
    return type.create(embed({ id: 'e0000002', source: 'book!C3' }).attrs);
  };
  const allowed = (
    before: EditorState,
    after: EditorState['doc'],
    actor: string,
    granted = suggestOnly,
  ) => checkDocumentChange({ before: before.doc, after, actor, permissions: granted });
  const suggested = (state: EditorState, tr: Transaction, author = 'writer') => {
    const rewritten = suggestTransaction(tr, state, { author, newId: () => 's0000001' });
    if (!rewritten) throw new Error('The change was not suggested.');
    return state.apply(rewritten).doc;
  };

  it('refuses a suggesting writer an inline embed inserted without its own suggestion mark', () => {
    const before = plain();
    const insert = () => before.tr.insert(endOf(before), created());
    expect(allowed(before, insert().doc, 'writer')).toBe(false);
    expect(allowed(before, suggested(before, insert(), 'owner'), 'writer')).toBe(false);
    expect(allowed(before, suggested(before, insert()), 'writer')).toBe(true);
  });

  it('refuses a suggesting writer a change to an inline embed’s source, pin, state or text', () => {
    const before = holding();
    const at = embedAt(before);
    for (const [name, value] of [
      ['source', 'book!Z9'],
      ['pinned', true],
      ['snapshot', 'r9'],
      ['text', '99'],
    ] as const) {
      expect(allowed(before, before.tr.setNodeAttribute(at, name, value).doc, 'writer')).toBe(
        false,
      );
    }
  });

  it('refuses a suggesting writer an inline embed removed outside a suggestion', () => {
    const before = holding();
    const at = embedAt(before);
    const remove = () => before.tr.delete(at, at + 1);
    expect(allowed(before, remove().doc, 'writer')).toBe(false);
    const proposed = suggested(before, remove());
    expect(allowed(before, proposed, 'writer')).toBe(true);
    expect(proposed.textBetween(0, proposed.content.size)).toContain('Total');
  });

  it('admits a writer who may edit inserting, changing and removing an inline embed', () => {
    const empty = plain();
    expect(allowed(empty, empty.tr.insert(endOf(empty), created()).doc, 'writer', editor)).toBe(
      true,
    );
    const before = holding();
    const at = embedAt(before);
    const repinned = before.tr.setNodeAttribute(at, 'pinned', true).doc;
    expect(allowed(before, repinned, 'writer', editor)).toBe(true);
    expect(allowed(before, before.tr.delete(at, at + 1).doc, 'writer', editor)).toBe(true);
  });
});

describe('DOCE-COLLAB-7.2 DOCE-OBJECTS-2.1 captions in a guarded room', () => {
  const suggestOnly = { edit: false, suggest: true, comment: true, decide: false };
  const editor = { edit: true, suggest: true, comment: true, decide: false };
  const captioned = (caption: string): DocumentFile['sections'][number]['content'][number] => ({
    type: 'table',
    attrs: { id: 't0000001' },
    content: [
      { type: 'caption', attrs: { id: 'c0000001' }, content: [text(caption)] },
      {
        type: 'tableRow',
        attrs: { id: 'r0000001' },
        content: [
          {
            type: 'tableCell',
            attrs: { id: 'd0000001' },
            content: [{ type: 'paragraph', attrs: { id: 'p0000001' }, content: [text('Cell')] }],
          },
        ],
      },
    ],
  });
  const stateOf = (caption: string) =>
    EditorState.create({
      doc: readDocumentFile(
        { formatVersion: 1, sections: [{ name: null, content: [captioned(caption)] }] },
        schema,
      ).doc,
    });
  // The caption's text: where it starts and ends.
  const captionText = (state: EditorState) => {
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'table_caption') at = pos + 1;
      return at < 0;
    });
    return { from: at, to: at + 'Limits'.length };
  };
  const allowed = (before: EditorState, after: EditorState['doc'], granted = suggestOnly) =>
    checkDocumentChange({ before: before.doc, after, actor: 'writer', permissions: granted });

  it('lets a caption’s text change as any text does: edited by an editor, suggested by a suggester', () => {
    const before = stateOf('Limits');
    const { from, to } = captionText(before);
    const edited = before.tr.insertText('Power limits', from, to);
    expect(allowed(before, edited.doc)).toBe(false);
    expect(allowed(before, edited.doc, editor)).toBe(true);
    const suggestion = suggestTransaction(before.tr.insertText('Power ', from), before, {
      author: 'writer',
      newId: () => 's0000001',
    });
    if (!suggestion) throw new Error('The change was not suggested.');
    expect(allowed(before, before.apply(suggestion).doc)).toBe(true);
  });

  it('refuses even an editor a caption showing text only the pages draw, or a table marked as a part of one split', async () => {
    const room = await setup({ granted: editor });
    try {
      const figure = stateOf('Limits').doc.firstChild?.firstChild?.child(1)?.firstChild;
      if (figure?.type.name !== 'table_figure') throw new Error('No table with its caption.');
      // Inserts a table after the room's paragraph.
      const insert = (node: typeof figure) =>
        change(room.doc, (state) => {
          let end = -1;
          state.doc.descendants((each, pos) => {
            if (end < 0 && each.type.name === 'paragraph') end = pos + each.nodeSize;
            return end < 0;
          });
          return state.apply(state.tr.insert(end, node));
        });
      const caption = figure.firstChild;
      const table = figure.lastChild;
      if (!caption || !table) throw new Error('No caption.');
      const shown = caption.type.create({ ...caption.attrs, continuedText: 'Not its text' });
      const withWidths = table.type.create(
        { ...table.attrs, projectedColumnWidths: [100] },
        table.content,
      );
      const withHeaderCount = table.type.create(
        { ...table.attrs, projectedHeaderRows: 0 },
        table.content,
      );
      for (const attack of [
        figure.type.create(figure.attrs, [shown, table]),
        figure.type.create({ splitPartIndex: 1 }, [caption, table]),
        figure.type.create(figure.attrs, [caption, withWidths]),
        figure.type.create(figure.attrs, [caption, withHeaderCount]),
      ]) {
        insert(attack);
        await room.provider.whenStored();
        expect(room.provider.getState().refusal).toBe('unauthorized-write');
        expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(file('Original'));
      }
    } finally {
      await room.close();
    }
  });

  it('refuses even an editor any block marked as what only the pages draw', async () => {
    const { nodes } = schema;
    const paragraphOf = (attrs: Record<string, unknown>) =>
      nodes.paragraph?.create({ dataId: 'p0000009', ...attrs }, schema.text('Part'));
    const listOf = (attrs: Record<string, unknown>) => {
      const paragraph = paragraphOf({});
      const item = paragraph && nodes.list_item?.create(attrs, paragraph);
      return item ? nodes.bullet_list?.create(null, item) : undefined;
    };
    // A code block in its holder after its caption, the holder or caption marked as given.
    const heldCode = (
      code: Record<string, unknown>,
      holder: Record<string, unknown> = {},
      continuedText: string | null = null,
    ) => {
      const block = nodes.code_block?.create(code, schema.text('x'));
      const caption = nodes.code_caption?.create({ continuedText });
      return block && caption ? nodes.code_figure?.create(holder, [caption, block]) : undefined;
    };
    const attacks: [string, ProseMirrorNode | undefined][] = [
      ['a paragraph marked as a part', paragraphOf({ splitPartIndex: 1 })],
      ['a placeholder paragraph', paragraphOf({ continuationPlaceholder: true })],
      ['a list item continued from a page', listOf({ orphanedListContinuation: true })],
      ['a list item marked as a part', listOf({ splitPartIndex: 0 })],
      ['a continued code block', heldCode({ codeBlockContinued: true })],
      ['code starting at a later line', heldCode({ codeLineStart: 5 })],
      ['code continuing a line from a page', heldCode({ codeLineContinued: true })],
      ['code with a projected gutter', heldCode({ codeGutterDigits: 4 })],
      ['a code holder marked as a part', heldCode({}, { splitPartIndex: 1 })],
      ['a code caption showing text only the pages draw', heldCode({}, {}, 'Not its text')],
      ['continued linked code', nodes.linked_code_block?.create({ codeBlockContinued: true })],
      [
        'linked code with a projected gutter',
        nodes.linked_code_block?.create({ codeGutterDigits: 4 }),
      ],
      ['contents from a later entry', nodes.toc_block?.create({ entryStart: 3 })],
      ['contents to an earlier entry', nodes.toc_block?.create({ entryEnd: 4 })],
      ['contents without its title', nodes.toc_block?.create({ showTitle: false })],
    ];
    // Every attribute only the pages set has its case here or in the caption case above.
    const attacked = new Set(
      [
        ...attacks.map(([, node]) => node),
        ...attacks.flatMap(([, node]) => node?.firstChild ?? []),
        ...attacks.flatMap(([, node]) => node?.lastChild ?? []),
      ]
        .flatMap((node) => (node ? [node] : []))
        .flatMap((node) =>
          Object.entries(wholeValuesOf(node.type.name))
            .filter(([attr, whole]) => node.attrs[attr] !== whole && node.attrs[attr] !== undefined)
            .map(([attr]) => attr),
        ),
    );
    attacked.add('continuedText');
    attacked.add('projectedColumnWidths');
    attacked.add('projectedHeaderRows');
    const pageOnly = new Set(
      [...Object.keys(FRAGMENT_RULES), 'table_caption', 'code_caption'].flatMap((name) =>
        Object.keys(wholeValuesOf(name)),
      ),
    );
    expect([...attacked].sort()).toEqual([...pageOnly].sort());
    for (const [name, attack] of attacks) {
      if (!attack) throw new Error(name);
      const room = await setup({ granted: editor });
      try {
        change(room.doc, (state) => {
          let end = -1;
          state.doc.descendants((each, pos) => {
            if (end < 0 && each.type.name === 'paragraph') end = pos + each.nodeSize;
            return end < 0;
          });
          return state.apply(state.tr.insert(end, attack));
        });
        await room.provider.whenStored();
        expect(room.provider.getState().refusal, name).toBe('unauthorized-write');
        expect(yjsToDocument(room.handle.snapshot(), { schema }), name).toEqual(file('Original'));
      } finally {
        await room.close();
      }
    }
  });

  it('refuses a footnote number set by hand in a room, from an editor or a writer who may only suggest', async () => {
    // The shared type of the room's first footnote marker.
    const markerOf = (type: Y.Type): Y.Type | null => {
      if (type.name === 'footnote_reference') return type;
      const value = type.toDelta() as unknown as {
        children: { start: { insert?: unknown; next: unknown } | null };
      };
      for (let op = value.children.start; op; op = op.next as typeof op) {
        if (!Array.isArray(op.insert)) continue;
        for (const child of op.insert as unknown[]) {
          const found = child instanceof Y.Type ? markerOf(child) : null;
          if (found) return found;
        }
      }
      return null;
    };
    for (const granted of [editor, suggestOnly]) {
      let current = editor;
      const room = await setup({ resolvePermissions: () => current });
      try {
        // An editor cites a footnote, which the room keeps.
        change(room.doc, (state) =>
          runCommand(caretAt(state, 'Original'), insertFootnote({ newId: () => 'n1' })),
        );
        expect(await room.provider.whenStored()).toBe(true);
        expect(room.provider.getState().refusal).toBeNull();
        const stored = yjsToDocument(room.handle.snapshot(), { schema });
        current = granted;
        const marker = markerOf(room.doc.get('content'));
        if (!marker) throw new Error('No footnote marker in the room.');
        room.doc.transact(() => marker.setAttr('footnoteNumber', 7));
        await room.provider.whenStored();
        expect(room.provider.getState().refusal, String(granted.edit)).toBe('unauthorized-write');
        expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(stored);
        expect(JSON.stringify(room.handle.snapshot())).not.toMatch(/footnoteNumber/);
      } finally {
        await room.close();
      }
    }
  });

  it('counts a change of the part a block is as an edit, refused to a writer who may only decide', () => {
    const before = stateOf('Limits');
    let at = -1;
    before.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === 'paragraph') at = pos;
      return at < 0;
    });
    const parted = before.apply(before.tr.setNodeAttribute(at, 'splitPartIndex', 1));
    const decider = { edit: false, suggest: false, comment: true, decide: true };
    expect(allowed(before, parted.doc, decider)).toBe(false);
    expect(allowed(before, parted.doc)).toBe(false);
  });

  // The room's document with a node added after its paragraph, built without the schema's checks,
  // as a writer sending raw content could.
  const withRaw = (doc: Y.Doc, added: ProseMirrorNode) => {
    const held = readContent(schema, doc.get('content'));
    if (!held) throw new Error('Missing seeded content.');
    let at = -1;
    held.descendants((each, pos) => {
      if (at < 0 && each.type.name === 'paragraph') at = pos;
      return at < 0;
    });
    const $at = held.resolve(at);
    let next = $at.parent.copy($at.parent.content.addToEnd(added));
    for (let depth = $at.depth - 1; depth >= 0; depth -= 1) {
      const node = $at.node(depth);
      next = node.copy(node.content.replaceChild($at.index(depth), next));
    }
    doc.get('content').applyDelta(diffNodes(held, next) as never);
  };

  // An editor's own broken shape is never taken: refused as a conflict, which a writer who keeps
  // sending them is cut off for, or for the writer's rights (DOCE-COLLAB-7.4).
  it('refuses even an editor a table, table holder or figure that is not whole', async () => {
    const figure = stateOf('Limits').doc.firstChild?.firstChild?.child(1)?.firstChild;
    const caption = figure?.firstChild;
    const table = figure?.lastChild;
    const image = createFigure(
      schema,
      { src: 'https://example.com/a.png', width: 40, height: 30 },
      'Board',
    );
    const block = schema.nodes.paragraph?.create(null, schema.text('Block'));
    if (figure?.type.name !== 'table_figure' || !caption || !table || !image || !block) {
      throw new Error('No table with its caption.');
    }
    const shapes: [string, ProseMirrorNode][] = [
      ['a table with no holder', table],
      ['a holder without its caption', figure.type.create(null, [table])],
      ['a holder with two captions', figure.type.create(null, [caption, caption, table])],
      ['a figure without its caption', image.type.create(image.attrs, [])],
      [
        'a block inside a caption',
        figure.type.create(null, [caption.type.create(caption.attrs, [block]), table]),
      ],
    ];
    for (const [name, shape] of shapes) {
      const room = await setup({ granted: editor });
      try {
        withRaw(room.doc, shape);
        // Judged on the reading an editor would fit, a shape is refused as a conflict, or for the
        // writer's rights when even that reading breaks a rule; either way the room keeps nothing.
        await vi.waitFor(() => {
          const { refusal, refusedChanges } = room.provider.getState();
          expect(refusal === 'unauthorized-write' || refusedChanges === 1, name).toBe(true);
        });
        expect(yjsToDocument(room.handle.snapshot(), { schema }), name).toEqual(file('Original'));
      } finally {
        await room.close();
      }
    }
  });

  // A table cannot be a suggested block (DOCE-SUGGESTIONS-1.5): the suggestion engine refuses to
  // insert one, suggesting a deletion of its text instead, and the room refuses a whole table
  // marked as a suggester's.
  it('refuses a suggester a whole table with its caption, even marked as the suggester’s', async () => {
    const room = await setup();
    try {
      const figure = stateOf('Limits').doc.firstChild?.firstChild?.child(1)?.firstChild;
      if (figure?.type.name !== 'table_figure') throw new Error('No table with its caption.');
      change(room.doc, (state) => {
        let end = -1;
        state.doc.descendants((each, pos) => {
          if (end < 0 && each.type.name === 'paragraph') end = pos + each.nodeSize;
          return end < 0;
        });
        // The suggestion engine makes no such change; a writer sending raw content could.
        const insertion = schema.marks.insertion;
        if (!insertion) throw new Error('Missing insertion.');
        const tr = state.tr.insert(end, figure);
        const suggested = tr.addMark(
          end,
          end + figure.nodeSize,
          insertion.create({ dataId: 's0000002', dataAuthor: 'writer' }),
        );
        let marked = 0;
        suggested.doc.descendants((each) => {
          if (each.isText && each.marks.some((mark) => mark.type === insertion)) marked += 1;
        });
        expect(marked).toBe(2);
        return state.apply(suggested);
      });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
      expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(file('Original'));
    } finally {
      await room.close();
    }
  });

  // A whole figure is a suggested block (DOCE-SUGGESTIONS-1.4): the figure carries the suggestion,
  // and its caption's text the same suggestion's marks, which name its writer.
  describe('a suggested whole figure', () => {
    const decider = { edit: false, suggest: false, comment: true, decide: true };
    const figured = (caption: string, more: boolean) =>
      EditorState.create({
        doc: readDocumentFile(
          {
            formatVersion: 1,
            sections: [
              {
                name: null,
                content: [
                  { type: 'paragraph', attrs: { id: 'p0000001' }, content: [text('Original')] },
                  ...(more
                    ? [
                        {
                          type: 'figure',
                          attrs: {
                            id: 'f0000001',
                            src: 'https://example.com/a.png',
                            width: 40,
                            height: 30,
                          },
                          content: [
                            {
                              type: 'caption',
                              attrs: { id: 'c0000002' },
                              content: caption ? [text(caption)] : [],
                            },
                          ],
                        },
                      ]
                    : []),
                ],
              },
            ],
          },
          schema,
        ).doc,
      });
    const figureAt = (state: EditorState) => {
      let at = -1;
      state.doc.descendants((node, pos) => {
        if (at < 0 && node.type.name === 'figure') at = pos;
        return at < 0;
      });
      return at;
    };
    let ids = 0;
    const suggested = (state: EditorState, tr: Transaction, author = 'writer') => {
      const out = suggestTransaction(tr, state, {
        author,
        newId: () => `s${(ids += 1).toString(16).padStart(7, '0')}`,
      });
      return out ? state.apply(out) : null;
    };
    const deleting = (state: EditorState, author = 'writer') => {
      const at = figureAt(state);
      const node = state.doc.nodeAt(at);
      return node ? suggested(state, state.tr.delete(at, at + node.nodeSize), author) : null;
    };
    const inserting = (author = 'writer') => {
      const empty = figured('', false);
      const source = figured('Board', true);
      const figure = source.doc.nodeAt(figureAt(source));
      let at = -1;
      empty.doc.descendants((node, pos) => {
        if (at < 0 && node.type.name === 'paragraph') at = pos + node.nodeSize;
        return at < 0;
      });
      return figure
        ? { empty, state: suggested(empty, empty.tr.insert(at, figure), author) }
        : null;
    };
    const decided = (state: EditorState, command: Command) => {
      let next = state;
      command(state, (tr) => (next = state.apply(tr)));
      return next;
    };
    const check = (
      before: EditorState,
      after: EditorState,
      granted: typeof suggestOnly,
      actor = 'writer',
    ) => checkDocumentChange({ before: before.doc, after: after.doc, actor, permissions: granted });

    it('lets a suggester suggest deleting a whole figure, and a decider accept or reject it', () => {
      const before = figured('Board', true);
      const deleted = deleting(before);
      if (!deleted) throw new Error('The deletion was not suggested.');
      expect(deleted.doc.nodeAt(figureAt(deleted))?.attrs.suggestionSplitKind).toBe('deletion');
      expect(check(before, deleted, suggestOnly)).toBe(true);
      expect(check(before, deleted, suggestOnly, 'other')).toBe(false);
      const accepted = decided(deleted, acceptAllSuggestions);
      expect(figureAt(accepted)).toBe(-1);
      expect(check(deleted, accepted, decider, 'decider')).toBe(true);
      expect(check(deleted, accepted, suggestOnly, 'other')).toBe(false);
      const rejected = decided(deleted, rejectAllSuggestions);
      expect(rejected.doc.eq(before.doc)).toBe(true);
      expect(check(deleted, rejected, decider, 'decider')).toBe(true);
      // Its writer may withdraw it.
      expect(check(deleted, rejected, suggestOnly)).toBe(true);
    });

    it('lets a suggester suggest inserting a whole figure, as theirs only', () => {
      const inserted = inserting();
      if (!inserted?.state) throw new Error('The insertion was not suggested.');
      const { empty, state } = inserted;
      expect(state.doc.nodeAt(figureAt(state))?.attrs).toMatchObject({
        suggestionSplitKind: 'insertion',
        dataAuthor: 'writer',
      });
      expect(check(empty, state, suggestOnly)).toBe(true);
      expect(check(empty, state, suggestOnly, 'other')).toBe(false);
      expect(check(state, decided(state, acceptAllSuggestions), decider, 'decider')).toBe(true);
      expect(check(state, decided(state, rejectAllSuggestions), decider, 'decider')).toBe(true);
      // Another suggester may suggest deleting it, as another writer's suggested text.
      const deleted = deleting(state, 'other');
      expect(deleted && check(state, deleted, suggestOnly, 'other')).toBe(true);
    });

    it('refuses a figure marked for deletion whose text takes no mark of its writer, which the engine never suggests', () => {
      const plain = figured('Board', true);
      const at = figureAt(plain);
      const figure = plain.doc.nodeAt(at);
      const { insertion, deletion } = schema.marks;
      if (!figure || !insertion || !deletion) throw new Error('No figure.');
      const caption = { from: at + 2, to: at + 2 + 'Board'.length };
      const marked = (type: typeof insertion, author: string) =>
        plain.apply(
          plain.tr.addMark(
            caption.from,
            caption.to,
            type.create({ dataId: 's0000088', dataAuthor: author }),
          ),
        );
      const asDeleted = (state: EditorState) =>
        state.tr.setNodeMarkup(at, null, {
          ...figure.attrs,
          suggestionSplitKind: 'deletion',
          suggestionSplitId: 's0000099',
        });
      // The caption is all the writer's own suggested text, which a deletion takes out outright.
      const own = marked(insertion, 'writer');
      const emptied = own.apply(asDeleted(own).delete(caption.from, caption.to));
      expect(check(own, emptied, suggestOnly)).toBe(false);
      expect(deleting(own)).toBeNull();
      // The caption is all suggested for deletion by another writer, whose marks stay.
      const theirs = marked(deletion, 'other');
      expect(check(theirs, theirs.apply(asDeleted(theirs)), suggestOnly)).toBe(false);
      expect(deleting(theirs)).toBeNull();
      // Deleting other text with it names the writer: the figure joins that text's suggestion.
      const start = at - 'Original'.length - 2;
      const both = suggested(own, own.tr.delete(start, at + figure.nodeSize));
      if (!both) throw new Error('The deletion was not suggested.');
      expect(both.doc.nodeAt(figureAt(both))?.attrs.suggestionSplitKind).toBe('deletion');
      expect(check(own, both, suggestOnly)).toBe(true);
      expect(check(own, both, suggestOnly, 'other')).toBe(false);
    });

    it('refuses a figure marked for deletion without its writer’s marks, or with another’s', () => {
      const before = figured('Board', true);
      const at = figureAt(before);
      const figure = before.doc.nodeAt(at);
      const deletion = schema.marks.deletion;
      if (!figure || !deletion) throw new Error('No figure.');
      const marked = before.apply(
        before.tr.setNodeMarkup(at, null, {
          ...figure.attrs,
          suggestionSplitKind: 'deletion',
          suggestionSplitId: 's0000099',
        }),
      );
      expect(check(before, marked, suggestOnly)).toBe(false);
      const caption = { from: at + 2, to: at + 2 + 'Board'.length };
      const by = (author: string) =>
        marked.apply(
          marked.tr.addMark(
            caption.from,
            caption.to,
            deletion.create({ dataId: 's0000099', dataAuthor: author }),
          ),
        );
      expect(check(before, by('other'), suggestOnly)).toBe(false);
      expect(check(before, by('writer'), suggestOnly)).toBe(true);
      // A figure with no caption text has nothing to name its writer: deleting it is not suggested.
      expect(deleting(figured('', true))).toBeNull();
    });
  });

  // A list of two items in the room, and an update deleting item `index` of it made from the room's
  // state as it is now, before any other writer's deletion.
  const listOfTwo = (room: Awaited<ReturnType<typeof setup>>) => {
    const { nodes } = schema;
    const item = (value: string) =>
      nodes.list_item?.create(null, nodes.paragraph?.create(null, schema.text(value)));
    const first = item('One');
    const second = item('Two');
    const list = first && second ? nodes.bullet_list?.create(null, [first, second]) : null;
    if (!list) throw new Error('No list.');
    change(room.doc, (state) => {
      let end = -1;
      state.doc.descendants((each, pos) => {
        if (end < 0 && each.type.name === 'paragraph') end = pos + each.nodeSize;
        return end < 0;
      });
      return state.apply(state.tr.insert(end, list));
    });
  };
  const deletingItem = (doc: Y.Doc, index: number) => {
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    const before = Y.encodeStateVector(copy);
    change(copy, (state) => {
      let at = -1;
      state.doc.descendants((each, pos) => {
        if (at < 0 && each.type.name === 'bullet_list') at = pos;
        return at < 0;
      });
      const found = state.doc.nodeAt(at);
      if (!found) throw new Error('No list.');
      let from = at + 1;
      for (let child = 0; child < index; child += 1) from += found.child(child).nodeSize;
      return state.apply(state.tr.delete(from, from + found.child(index).nodeSize));
    });
    const update = Y.encodeStateAsUpdate(copy, before);
    copy.destroy();
    return update;
  };

  // Two editors' changes, each allowed alone, that together would leave a list with no items: the
  // room reads each change exactly as it comes, so it refuses the later one rather than take a
  // shape no reader can read. The writer may make it, so the refusal is a conflict: it stays
  // connected, ends on the room's content and keeps writing (DOCE-COLLAB-7.4).
  it.skipIf(ROOM_LAYOUT !== 'tree')(
    'DOCE-COLLAB-7.4 refuses the later of two editors’ changes that together leave a shape the schema refuses, and keeps that writer',
    async () => {
      const room = await setup({ granted: editor });
      try {
        listOfTwo(room);
        await room.provider.whenStored();
        await vi.waitFor(() =>
          expect(readContent(schema, room.observerDoc.get('content'))?.textContent).toContain(
            'Two',
          ),
        );
        expect(room.provider.getState().refusal).toBeNull();
        // Each writer deletes a different item, from the same state, before seeing the other's.
        const firstDeleted = deletingItem(room.doc, 0);
        const secondDeleted = deletingItem(room.doc, 1);
        Y.applyUpdate(room.doc, firstDeleted);
        await room.provider.whenStored();
        expect(room.provider.getState().refusal).toBeNull();
        const stored = () => yjsToDocument(room.handle.snapshot(), { schema });
        const admitted = stored();
        expect(JSON.stringify(admitted)).not.toContain('One');
        expect(JSON.stringify(admitted)).toContain('Two');
        // The other writer's change comes after it: the room refuses it and stays whole.
        Y.applyUpdate(room.observerDoc, secondDeleted);
        await vi.waitFor(() => expect(room.observer.doc).not.toBe(room.observerDoc));
        expect(stored()).toEqual(admitted);
        expect(room.observer.getState()).toMatchObject({
          status: 'connected',
          refusal: null,
          refusedChanges: 1,
          hasUnconfirmedChanges: false,
        });
        // Its document is the room's again, and the guard's reading still the room's.
        expect(yjsToDocument(Y.encodeStateAsUpdate(room.observer.doc), { schema })).toEqual(
          admitted,
        );
        // Its next honest change, on the same connection, is taken.
        change(room.observer.doc, (state) => state.apply(state.tr.insertText('Next ', 1)));
        await room.observer.whenStored();
        expect(JSON.stringify(stored())).toContain('Next ');
        expect(room.events.filter((event) => event.type === 'guard-repaired')).toEqual([]);
        expect(room.observer.getState().refusal).toBeNull();
      } finally {
        await room.close();
      }
    },
  );

  // In the flowing layout a list is an attribute of its blocks, so a list with no items cannot be
  // left: two editors deleting one item each leave no list, and the room takes both
  // (DOCE-COLLAB-6.10).
  it.skipIf(ROOM_LAYOUT !== 'flow')(
    'DOCE-COLLAB-6.10 takes both of two editors’ deletions of a list’s items, leaving no list',
    async () => {
      const room = await setup({ granted: editor });
      try {
        listOfTwo(room);
        await room.provider.whenStored();
        await vi.waitFor(() =>
          expect(readContent(schema, room.observerDoc.get('content'))?.textContent).toContain(
            'Two',
          ),
        );
        const firstDeleted = deletingItem(room.doc, 0);
        const secondDeleted = deletingItem(room.doc, 1);
        Y.applyUpdate(room.doc, firstDeleted);
        await room.provider.whenStored();
        Y.applyUpdate(room.observerDoc, secondDeleted);
        await room.observer.whenStored();
        expect(room.provider.getState()).toMatchObject({ refusal: null, refusedChanges: 0 });
        expect(room.observer.getState()).toMatchObject({ refusal: null, refusedChanges: 0 });
        const stored = JSON.stringify(yjsToDocument(room.handle.snapshot(), { schema }));
        expect(stored).not.toContain('One');
        expect(stored).not.toContain('Two');
        expect(stored).not.toContain('bulletList');
      } finally {
        await room.close();
      }
    },
  );

  // The same merge from a writer who may only suggest: deleting text is not theirs to do, so the
  // refusal is for their rights and cuts them off as before (DOCE-COLLAB-7.4).
  it('DOCE-COLLAB-7.4 cuts off a writer who may only suggest, whatever the merge', async () => {
    let granted = editor;
    const room = await setup({ resolvePermissions: () => granted });
    try {
      listOfTwo(room);
      await room.provider.whenStored();
      const secondDeleted = deletingItem(room.doc, 1);
      Y.applyUpdate(room.doc, deletingItem(room.doc, 0));
      await room.provider.whenStored();
      const admitted = yjsToDocument(room.handle.snapshot(), { schema });
      // The second writer may only suggest.
      granted = permissions;
      Y.applyUpdate(room.observerDoc, secondDeleted);
      await vi.waitFor(() => expect(room.observer.getState().refusal).toBe('unauthorized-write'));
      expect(room.observer.getState().refusedChanges).toBe(0);
      expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(admitted);
    } finally {
      await room.close();
    }
  });

  // A writer who keeps sending a shape the schema refuses is cut off once the room's limit is
  // reached (DOCE-COLLAB-7.4).
  it('DOCE-COLLAB-7.4 cuts off a writer who sends broken shapes again and again', async () => {
    const figure = stateOf('Limits').doc.firstChild?.firstChild?.child(1)?.firstChild;
    const table = figure?.lastChild;
    if (!table) throw new Error('No table.');
    const room = await setup({ granted: editor, conflicts: 2 });
    try {
      for (const expected of [1, 2]) {
        withRaw(room.provider.doc, table);
        await vi.waitFor(() => expect(room.provider.getState().refusedChanges).toBe(expected));
        expect(room.provider.getState().status).toBe('connected');
      }
      withRaw(room.provider.doc, table);
      await vi.waitFor(() => expect(room.provider.getState().refusal).toBe('unauthorized-write'));
      expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(file('Original'));
    } finally {
      await room.close();
    }
  });

  it('accepts a whole table with its caption from an editor', async () => {
    const room = await setup({ granted: editor });
    try {
      const figure = stateOf('Limits').doc.firstChild?.firstChild?.child(1)?.firstChild;
      if (figure?.type.name !== 'table_figure') throw new Error('No table with its caption.');
      change(room.doc, (state) => {
        let end = -1;
        state.doc.descendants((each, pos) => {
          if (end < 0 && each.type.name === 'paragraph') end = pos + each.nodeSize;
          return end < 0;
        });
        return state.apply(state.tr.insert(end, figure));
      });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBeNull();
      const stored = yjsToDocument(room.handle.snapshot(), { schema });
      expect(stored?.sections[0]?.content[1]?.content?.[0]).toMatchObject({
        type: 'caption',
        content: [{ type: 'text', text: 'Limits' }],
      });
    } finally {
      await room.close();
    }
  });
});

describe('DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.4 the blocks a pending suggestion holds', () => {
  const permissions = { edit: false, suggest: true, comment: true, decide: true };
  const deleted = (value: string, id: string, thread?: string) => ({
    type: 'text',
    text: value,
    marks: [{ type: 'deletion', attrs: { id, author: 'other', ...(thread ? { thread } : {}) } }],
  });

  // Marks the figure for deletion under a suggestion id, as a suggest and decide writer.
  function markFigure(runs: readonly object[], id: string) {
    const before = EditorState.create({
      doc: readDocumentFile(
        {
          formatVersion: 1,
          sections: [
            {
              name: null,
              content: [
                { type: 'paragraph', attrs: { id: 'p0000001' }, content: runs },
                {
                  type: 'figure',
                  attrs: {
                    id: 'f0000001',
                    src: 'https://example.com/a.png',
                    width: 40,
                    height: 30,
                  },
                  content: [{ type: 'caption', content: [text('Board')] }],
                },
              ],
            },
          ],
        },
        schema,
      ).doc,
    });
    let at = -1;
    before.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === 'figure') at = pos;
      return at < 0;
    });
    const figure = before.doc.nodeAt(at);
    if (!figure) throw new Error('No figure.');
    const after = before.apply(
      before.tr.setNodeMarkup(at, null, {
        ...figure.attrs,
        suggestionSplitKind: 'deletion',
        suggestionSplitId: id,
      }),
    );
    return checkDocumentChange({
      before: before.doc,
      after: after.doc,
      actor: 'writer',
      permissions,
    });
  }

  it('refuses a writer who may suggest and decide but not edit a block put under another writer’s pending suggestion', () => {
    expect(markFigure([deleted('Original', 's0000050')], 's0000050')).toBe(false);
  });

  it('refuses a block put under a later id of another writer’s suggestion joined by one comment thread', () => {
    const runs = [deleted('Origi', 's0000050', 'c0000001'), deleted('nal', 's0000051', 'c0000001')];
    expect(markFigure(runs, 's0000051')).toBe(false);
  });
});

describe('DOCE-COLLAB-7.2 DOCE-OBJECTS-2.1 code captions in a guarded room', () => {
  const suggestOnly = { edit: false, suggest: true, comment: true, decide: false };
  const editor = { edit: true, suggest: true, comment: true, decide: false };
  type Stored = DocumentFile['sections'][number]['content'][number];
  const code = (caption: Stored[]): Stored => ({
    type: 'codeBlock',
    attrs: { id: 'k0000001' },
    content: [{ type: 'caption', content: caption }, text('x = 1')],
  });
  const stateOf = (caption: Stored[]) =>
    EditorState.create({
      doc: readDocumentFile(
        { formatVersion: 1, sections: [{ name: null, content: [code(caption)] }] },
        schema,
      ).doc,
    });
  // Where the code's caption text starts.
  const captionStart = (state: EditorState) => {
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'code_caption') at = pos + 1;
      return at < 0;
    });
    return at;
  };
  const allowed = (before: EditorState, after: EditorState['doc'], granted = suggestOnly) =>
    checkDocumentChange({ before: before.doc, after, actor: 'writer', permissions: granted });
  // The room's held code block, as an editor's own state builds it.
  const heldCode = () => {
    const figure = stateOf([text('Setup')]).doc.firstChild?.firstChild?.child(1)?.firstChild;
    if (figure?.type.name !== 'code_figure') throw new Error('No code block with its caption.');
    return figure;
  };
  // Inserts a node after the room's paragraph.
  const insertAfterParagraph = (doc: Y.Doc, node: ProseMirrorNode, mark?: Mark) =>
    change(doc, (state) => {
      let end = -1;
      state.doc.descendants((each, pos) => {
        if (end < 0 && each.type.name === 'paragraph') end = pos + each.nodeSize;
        return end < 0;
      });
      const tr = state.tr.insert(end, node);
      return state.apply(mark ? tr.addMark(end, end + node.nodeSize, mark) : tr);
    });

  it('lets a code caption’s text change as any text does: edited by an editor, suggested by a suggester', () => {
    const before = stateOf([text('Setup')]);
    const from = captionStart(before);
    const edited = before.tr.insertText('First setup', from, from + 'Setup'.length);
    expect(allowed(before, edited.doc)).toBe(false);
    expect(allowed(before, edited.doc, editor)).toBe(true);
    const suggestion = suggestTransaction(before.tr.insertText('First ', from), before, {
      author: 'writer',
      newId: () => 's0000001',
    });
    if (!suggestion) throw new Error('The change was not suggested.');
    expect(allowed(before, before.apply(suggestion).doc)).toBe(true);
  });

  it('leaves another writer’s suggestion in a code caption to them and to deciders', () => {
    const theirs = {
      type: 'text',
      text: 'First ',
      marks: [{ type: 'insertion', attrs: { id: 's0000009', author: 'other' } }],
    };
    const before = stateOf([theirs, text('Setup')]);
    const from = captionStart(before);
    const insertion = schema.marks.insertion;
    if (!insertion) throw new Error('Missing insertion.');
    const taken = before.tr.removeMark(from, from + 'First '.length, insertion);
    const dropped = before.tr.delete(from, from + 'First '.length);
    expect(allowed(before, taken.doc)).toBe(false);
    expect(allowed(before, dropped.doc)).toBe(false);
  });

  it('refuses even an editor a code block, or its holder, that is not whole', async () => {
    const figure = heldCode();
    const caption = figure.firstChild;
    const block = figure.lastChild;
    const paragraph = schema.nodes.paragraph?.create(null, schema.text('Block'));
    if (!caption || !block || !paragraph) throw new Error('No caption.');
    const shapes: [string, ProseMirrorNode][] = [
      ['a code block with no holder', block],
      ['a holder without its caption', figure.type.create(null, [block])],
      ['a holder with two captions', figure.type.create(null, [caption, caption, block])],
      [
        'a block inside a caption',
        figure.type.create(null, [caption.type.create(caption.attrs, [paragraph]), block]),
      ],
    ];
    for (const [name, shape] of shapes) {
      const room = await setup({ granted: editor });
      try {
        // Built without the schema's checks, as a writer sending raw content could.
        const held = readContent(schema, room.doc.get('content'));
        if (!held) throw new Error('Missing seeded content.');
        let at = -1;
        held.descendants((each, pos) => {
          if (at < 0 && each.type.name === 'paragraph') at = pos;
          return at < 0;
        });
        const $at = held.resolve(at);
        let next = $at.parent.copy($at.parent.content.addToEnd(shape));
        for (let depth = $at.depth - 1; depth >= 0; depth -= 1) {
          const node = $at.node(depth);
          next = node.copy(node.content.replaceChild($at.index(depth), next));
        }
        room.doc.get('content').applyDelta(diffNodes(held, next) as never);
        // Refused as a conflict, or for the writer's rights; either way the room keeps nothing.
        await vi.waitFor(() => {
          const { refusal, refusedChanges } = room.provider.getState();
          expect(refusal === 'unauthorized-write' || refusedChanges === 1, name).toBe(true);
        });
        expect(yjsToDocument(room.handle.snapshot(), { schema }), name).toEqual(file('Original'));
      } finally {
        await room.close();
      }
    }
  });

  // A code block is no suggested block: inserting or deleting a whole one while suggesting is
  // refused, and the room refuses a whole code block marked as a suggester's.
  it('refuses a suggester a whole code block with its caption, even marked as the suggester’s', async () => {
    const room = await setup();
    try {
      const insertion = schema.marks.insertion?.create({
        dataId: 's0000002',
        dataAuthor: 'writer',
      });
      if (!insertion) throw new Error('Missing insertion.');
      insertAfterParagraph(room.doc, heldCode(), insertion);
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
      expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(file('Original'));
    } finally {
      await room.close();
    }
  });

  it('accepts a whole code block with its caption from an editor, stored with its caption first', async () => {
    const room = await setup({ granted: editor });
    try {
      insertAfterParagraph(room.doc, heldCode());
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBeNull();
      const stored = yjsToDocument(room.handle.snapshot(), { schema });
      expect(stored?.sections[0]?.content[1]).toMatchObject({
        type: 'codeBlock',
        content: [{ type: 'caption', content: [{ type: 'text', text: 'Setup' }] }, text('x = 1')],
      });
    } finally {
      await room.close();
    }
  });

  // The holder is no stored element; its caption and code each keep an id of their own, so an
  // honest code block leaves the count of elements without an id where it was (DOCE-COLLAB-7.5).
  it('DOCE-COLLAB-7.5 keeps a code block’s caption and code on ids of their own, the holder on none', async () => {
    const room = await setup({ granted: editor });
    try {
      insertAfterParagraph(room.doc, heldCode());
      await room.provider.whenStored();
      expect(room.provider.getState()).toMatchObject({ refusal: null, refusedChanges: 0 });
      const stored = readContent(schema, room.snapshot().get('content'));
      const ids: Record<string, unknown[]> = {};
      stored?.descendants((node) => {
        if (node.type.name.startsWith('code_'))
          (ids[node.type.name] ??= []).push(node.attrs.dataId ?? null);
      });
      expect(ids.code_figure).toEqual([null]);
      for (const type of ['code_caption', 'code_block'])
        expect(ids[type]).toEqual([expect.stringMatching(/^[a-f0-9]{8}$/)]);
      // The same block with a caption that has no id of its own is refused, and nothing stored.
      const before = yjsToDocument(room.handle.snapshot(), { schema });
      const figure = heldCode();
      const caption = figure.firstChild;
      const block = figure.lastChild;
      if (!caption || !block) throw new Error('No caption.');
      const unnamed = figure.type.create(figure.attrs, [
        caption.type.create({ ...caption.attrs, dataId: null }, caption.content),
        block.type.create({ ...block.attrs, dataId: 'c0de0001' }, block.content),
      ]);
      change(
        room.doc,
        (state) => {
          let end = -1;
          state.doc.descendants((each, pos) => {
            if (end < 0 && each.type.name === 'paragraph') end = pos + each.nodeSize;
            return end < 0;
          });
          return state.apply(state.tr.insert(end, unnamed));
        },
        true,
      );
      await vi.waitFor(() => expect(room.provider.getState().refusedChanges).toBe(1));
      expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(before);
    } finally {
      await room.close();
    }
  });

  it('admits a footnote suggested in a code caption, cited in reading order before another', () => {
    const before = caretAt(
      footnoteState([
        code([text('Setup')]),
        {
          type: 'paragraph',
          content: [
            text('Before after.'),
            { type: 'footnote', attrs: { id: 'n1' }, content: [text('Old')] },
          ],
        },
      ]),
      'Setup',
      5,
    );
    let after = before;
    insertFootnote({ newId: () => 'n0' })(before, (tr) => {
      const rewritten = suggestTransaction(tr, before, {
        author: 'writer',
        newId: () => 's0000001',
      });
      if (!rewritten) throw new Error('The change was not suggested.');
      after = before.apply(rewritten);
    });
    let citedIn = '';
    after.doc.descendants((node, _pos, parent) => {
      if (node.type.name === 'footnote_reference' && node.attrs.footnoteId === 'n0') {
        citedIn = parent?.type.name ?? '';
      }
    });
    expect(citedIn).toBe('code_caption');
    expect(footnoteParts(after).filter((part) => part.startsWith('marker:'))).toEqual([
      'marker:n0',
      'marker:n1',
    ]);
    expect(
      checkDocumentChange({
        before: before.doc,
        after: after.doc,
        actor: 'writer',
        permissions: suggestOnly,
      }),
    ).toBe(true);
    expect(
      checkDocumentChange({
        before: before.doc,
        after: after.doc,
        actor: 'other',
        permissions: suggestOnly,
      }),
    ).toBe(false);
  });
});

describe('DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.4 a table suggested whole in a room', () => {
  const decider = { edit: false, suggest: true, comment: true, decide: true };
  const tableWith = (
    id: string,
    cell: string,
  ): DocumentFile['sections'][number]['content'][number] => ({
    type: 'table',
    attrs: { id },
    content: [
      { type: 'caption', content: [text(id)] },
      { type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph(text(cell))] }] },
    ],
  });
  const tables: DocumentFile = {
    formatVersion: 1,
    template: null,
    sections: [
      {
        name: null,
        content: [
          { type: 'paragraph', attrs: { id: 'a0000001' }, content: [text('Intro')] },
          tableWith('t1', 'One'),
          tableWith('t2', 'Two'),
          { type: 'paragraph', attrs: { id: 'a0000002' }, content: [text('Outro')] },
        ],
      },
    ],
  };
  // Where each table's holder starts.
  const holders = (state: EditorState) => {
    const found: { node: ProseMirrorNode; pos: number }[] = [];
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'table_figure') found.push({ node, pos });
      return node.type.name !== 'table_figure';
    });
    return found;
  };
  const suggestAs = (state: EditorState, tr: Transaction, author: string, id = 's0000001') => {
    const rewritten = suggestTransaction(tr, state, { author, newId: () => id });
    if (!rewritten) throw new Error('The change was not suggested.');
    return state.apply(rewritten);
  };
  // Suggests a table after the opening paragraph, as `author`.
  const insertAs = (author: string) => (state: EditorState) => {
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (at < 0 && node.isText) at = pos + 1;
      return at < 0;
    });
    const placed = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
    let next = placed;
    insertTable({ rows: 1, columns: 1 })(placed, (tr) => {
      next = suggestAs(placed, tr, author);
    });
    return next;
  };
  // The suggestion kind of each table in the room.
  const kindsIn = (doc: Y.Doc) => {
    const content = readContent(schema, doc.get('content'));
    if (!content) return [];
    return holders(EditorState.create({ doc: content })).map(
      ({ node }) => node.attrs.suggestionSplitKind,
    );
  };
  // Makes a change in a room as the guarded writer, and says whether the room refused it.
  async function inRoom(
    options: Parameters<typeof setup>[0],
    action: (state: EditorState) => EditorState,
  ): Promise<{ refused: boolean; kinds: unknown[] }> {
    const room = await setup({ ...options, seeded: options?.seeded ?? { file: tables } });
    try {
      change(room.doc, action);
      await room.provider.whenStored();
      return {
        refused: room.provider.getState().refusal !== null,
        kinds: kindsIn(room.snapshot()),
      };
    } finally {
      await room.close();
    }
  }
  const decide =
    (policy: SuggestionPolicy, decision: 'accept' | 'reject') => (state: EditorState) => {
      let next = state;
      if (!decideWithPolicy(policy, decision)(state, (tr) => (next = state.apply(tr))))
        throw new Error('Nothing was decided.');
      return next;
    };
  const pending = { file: tables, change: insertAs('owner') };

  it('admits a writer’s honest table insertion and whole-table deletion', async () => {
    expect(await inRoom({}, insertAs('writer'))).toEqual({
      refused: false,
      kinds: ['insertion', null, null],
    });
    const deleted = await inRoom({}, (state) => {
      const [first] = holders(state);
      if (!first) throw new Error('No table.');
      return suggestAs(
        state,
        state.tr.delete(first.pos, first.pos + first.node.nodeSize),
        'writer',
      );
    });
    expect(deleted).toEqual({ refused: false, kinds: ['deletion', null] });
  });

  it('admits the owner’s withdrawal of their pending table', async () => {
    const own = { file: tables, change: insertAs('writer') };
    const withdrawn = await inRoom(
      { seeded: own },
      decide({ me: 'writer', canWithdraw: true, canDecide: false }, 'reject'),
    );
    expect(withdrawn).toEqual({ refused: false, kinds: [null, null] });
  });

  it('admits a decider’s accepting or rejecting another writer’s table, and refuses one who may only suggest', async () => {
    const reviewer = { me: 'writer', canDecide: true };
    expect(await inRoom({ seeded: pending, granted: decider }, decide(reviewer, 'accept'))).toEqual(
      {
        refused: false,
        kinds: [null, null, null],
      },
    );
    expect(await inRoom({ seeded: pending, granted: decider }, decide(reviewer, 'reject'))).toEqual(
      {
        refused: false,
        kinds: [null, null],
      },
    );
    expect((await inRoom({ seeded: pending }, decide(reviewer, 'reject'))).refused).toBe(true);
  });

  it('refuses moving another writer’s whole-table deletion onto a table they did not choose', async () => {
    // The owner's one suggestion deletes the first table whole and text around and after it, so
    // its extent stays as a block deletion moves from one table to the other.
    const owned = {
      file: tables,
      change: (state: EditorState) => {
        const [first] = holders(state);
        const at = (value: string) => {
          let found = -1;
          state.doc.descendants((node, pos) => {
            if (found < 0 && node.text === value) found = pos;
            return found < 0;
          });
          return found;
        };
        if (!first) throw new Error('No table.');
        const all = state.tr
          .delete(at('Outro'), at('Outro') + 2)
          .delete(at('Two'), at('Two') + 2)
          .delete(first.pos, first.pos + first.node.nodeSize)
          .delete(at('Intro'), at('Intro') + 2);
        return suggestAs(state, all, 'owner', 's0000005');
      },
    };
    const moved = await inRoom({ seeded: owned, granted: decider }, (state) => {
      const [first, second] = holders(state);
      if (!first || !second) throw new Error('No tables.');
      return state.apply(
        state.tr
          .setNodeAttribute(first.pos, 'suggestionSplitKind', null)
          .setNodeAttribute(first.pos, 'suggestionSplitId', null)
          .setNodeAttribute(second.pos, 'suggestionSplitKind', 'deletion')
          .setNodeAttribute(second.pos, 'suggestionSplitId', 's0000005'),
      );
    });
    expect(moved).toEqual({ refused: true, kinds: ['deletion', null] });
  });
});

describe('DOCE-COLLAB-7.5 element ids in a guarded room', () => {
  const positionOf = (doc: ProseMirrorNode, matches: (node: ProseMirrorNode) => boolean) => {
    let at = -1;
    doc.descendants((node, pos) => {
      if (at < 0 && matches(node)) at = pos;
      return at < 0;
    });
    return at;
  };
  const editor = { edit: true, suggest: true, comment: true, decide: true };
  const paragraphAfterFirst = (state: EditorState, id: string, text: string) => {
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === 'paragraph') at = pos + node.nodeSize;
      return at < 0;
    });
    return state.tr.insert(at, schema.node('paragraph', { dataId: id }, schema.text(text)));
  };
  const suggesting = (doc: Y.Doc, id: string, text: string) =>
    change(
      doc,
      (state) => {
        const proposal = suggestTransaction(paragraphAfterFirst(state, id, text), state, {
          author: 'writer',
          newId: () => `s${id.slice(1)}`,
        });
        if (!proposal) throw new Error('Unsupported proposal.');
        // The engine gives a suggested block an id of its own; a writer may send any.
        const suggested = state.apply(proposal);
        const at = positionOf(
          suggested.doc,
          (node) => node.attrs.suggestionSplitKind === 'insertion',
        );
        return suggested.apply(suggested.tr.setNodeAttribute(at, 'dataId', id));
      },
      true,
    );
  const idsOf = (room: Awaited<ReturnType<typeof setup>>) => {
    const ids: string[] = [];
    const stored = yjsToDocument(room.handle.snapshot(), { schema });
    JSON.stringify(stored, (key, value: unknown) => {
      if (key === 'id' && typeof value === 'string') ids.push(value);
      return value;
    });
    return ids;
  };

  // A suggester's block whose id copies another element's would let one suggestion's signature
  // name two blocks; the room refuses it whole and keeps the writer (DOCE-COLLAB-7.5).
  it('refuses a suggested block whose id copies an existing element’s, and keeps the writer', async () => {
    const room = await setup();
    try {
      const before = yjsToDocument(room.handle.snapshot(), { schema });
      suggesting(room.provider.doc, 'a0000001', 'Copy');
      await vi.waitFor(() => expect(room.provider.getState().refusedChanges).toBe(1));
      expect(room.provider.getState()).toMatchObject({ status: 'connected', refusal: null });
      expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(before);
      // The same block with an id of its own is taken on the same connection.
      suggesting(room.provider.doc, 'a0000002', 'Own');
      await room.provider.whenStored();
      expect(idsOf(room).filter((id) => id === 'a0000001')).toHaveLength(1);
      expect(idsOf(room)).toContain('a0000002');
      expect(room.events.filter((event) => event.type === 'guard-repaired')).toEqual([]);
    } finally {
      await room.close();
    }
  });

  // Two editors who each move the same block, before seeing the other's move, would leave it twice
  // with one id: the later move is refused as a conflict and its writer reloaded (DOCE-COLLAB-7.5).
  it('refuses the later of two moves of one block as a conflict', async () => {
    const room = await setup({ granted: editor });
    try {
      change(room.doc, (state) => state.apply(paragraphAfterFirst(state, 'a0000002', 'Second')));
      await room.provider.whenStored();
      await vi.waitFor(() =>
        expect(readContent(schema, room.observerDoc.get('content'))?.textContent).toContain(
          'Second',
        ),
      );
      const moving = (doc: Y.Doc) => {
        const copy = new Y.Doc();
        Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
        const vector = Y.encodeStateVector(copy);
        change(copy, (state) => {
          const at = positionOf(state.doc, (node) => node.type.name === 'paragraph');
          const first = state.doc.nodeAt(at);
          if (!first) throw new Error('No first paragraph.');
          const moved = state.tr.delete(at, at + first.nodeSize);
          const content = positionOf(moved.doc, (node) => node.type.name === 'page_content');
          const end = content + (moved.doc.nodeAt(content)?.nodeSize ?? 0) - 1;
          return state.apply(moved.insert(end, first));
        });
        const update = Y.encodeStateAsUpdate(copy, vector);
        copy.destroy();
        return update;
      };
      const firstMove = moving(room.doc);
      const secondMove = moving(room.observerDoc);
      Y.applyUpdate(room.doc, firstMove);
      await room.provider.whenStored();
      const admitted = yjsToDocument(room.handle.snapshot(), { schema });
      Y.applyUpdate(room.observerDoc, secondMove);
      await vi.waitFor(() => expect(room.observer.getState().refusedChanges).toBe(1));
      expect(room.observer.getState()).toMatchObject({ status: 'connected', refusal: null });
      expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(admitted);
      expect(idsOf(room).filter((id) => id === 'a0000001')).toHaveLength(1);
    } finally {
      await room.close();
    }
  });
});

describe('DOCE-COLLAB-7.5 blocks without an id of their own', () => {
  const editor = { edit: true, suggest: true, comment: true, decide: true };
  const afterFirstParagraph = (doc: ProseMirrorNode) => {
    let at = -1;
    doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === 'paragraph') at = pos + node.nodeSize;
      return at < 0;
    });
    return at;
  };
  // A suggested paragraph sent with `id` as its element id, which the engine never sends.
  const suggestWithId = (doc: Y.Doc, id: string | null) =>
    change(
      doc,
      (state) => {
        const tr = state.tr.insert(
          afterFirstParagraph(state.doc),
          schema.node('paragraph', null, schema.text('Mine')),
        );
        const proposal = suggestTransaction(tr, state, {
          author: 'writer',
          newId: () => 's0000009',
        });
        if (!proposal) throw new Error('No proposal.');
        const suggested = state.apply(proposal);
        let block = -1;
        suggested.doc.descendants((node, pos) => {
          if (block < 0 && node.attrs.suggestionSplitKind === 'insertion') block = pos;
          return block < 0;
        });
        return suggested.apply(suggested.tr.setNodeAttribute(block, 'dataId', id));
      },
      true,
    );

  // Another suggester's editor would give such a block an id of its own at its next structural
  // change, changing the first suggestion's blocks, and be cut off for it: the room refuses the
  // block, as a change that does not fit, so nothing of it is applied.
  it.each([null, '', 'x'])(
    'refuses a suggested block with the id %j, and takes the next suggester’s Enter',
    async (id) => {
      const room = await setup({ observerActor: 'other' });
      try {
        const start = readContent(schema, room.observerDoc.get('content'));
        if (!start) throw new Error('No content.');
        const other = headlessEditor(start, {
          doc: room.observerDoc,
          isRemoteOrigin: room.observer.isRemoteOrigin,
          plugins: [createElementIds({ author: () => 'other' })],
        });
        const before = yjsToDocument(room.handle.snapshot(), { schema });
        suggestWithId(room.doc, id);
        await vi.waitFor(() => expect(room.provider.getState().refusedChanges).toBe(1));
        expect(room.provider.getState()).toMatchObject({ status: 'connected', refusal: null });
        expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(before);
        // The other suggester presses Enter at the end of the first paragraph.
        const split = other.state.tr.split(afterFirstParagraph(other.state.doc) - 1);
        const proposal = suggestTransaction(split, other.state, {
          author: 'other',
          newId: () => 's000000a',
        });
        if (!proposal) throw new Error('No proposal.');
        other.dispatch(proposal);
        await room.observer.whenStored();
        expect(room.observer.getState().refusal).toBeNull();
        expect(yjsToDocument(room.handle.snapshot(), { schema })).not.toEqual(before);
      } finally {
        await room.close();
      }
    },
  );

  // A room whose stored content already holds an id twice keeps working, and gains no third copy.
  it('tolerates an id a stored room holds twice, and refuses a third copy of it', async () => {
    const copyOfFirst = (state: EditorState) =>
      state.apply(
        state.tr.insert(
          afterFirstParagraph(state.doc),
          schema.node('paragraph', { dataId: 'a0000001' }, schema.text('Copy')),
        ),
      );
    const room = await setup({
      granted: editor,
      seeded: { file: file('First'), change: copyOfFirst, raw: true },
    });
    try {
      const copies = () =>
        JSON.stringify(yjsToDocument(room.handle.snapshot(), { schema })).split('"a0000001"')
          .length - 1;
      expect(copies()).toBe(2);
      change(
        room.doc,
        (state) => state.apply(state.tr.insertText(' Typed', afterFirstParagraph(state.doc) - 1)),
        true,
      );
      await room.provider.whenStored();
      expect(JSON.stringify(yjsToDocument(room.handle.snapshot(), { schema }))).toContain('Typed');
      change(room.doc, copyOfFirst, true);
      await vi.waitFor(() => expect(room.provider.getState().refusedChanges).toBe(1));
      expect(copies()).toBe(2);
    } finally {
      await room.close();
    }
  });
});

describe('DOCE-COLLAB-7.5 two type changes of one block', () => {
  const retype = (doc: Y.Doc, level: number) => {
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    const vector = Y.encodeStateVector(copy);
    change(copy, (state) => {
      let at = -1;
      state.doc.descendants((node, pos) => {
        if (at < 0 && node.type.name === 'paragraph') at = pos;
        return at < 0;
      });
      const node = state.doc.nodeAt(at);
      if (!node) throw new Error('No paragraph.');
      return state.apply(
        state.tr.setNodeMarkup(at, schema.nodes.heading ?? null, { ...node.attrs, level }),
      );
    });
    const update = Y.encodeStateAsUpdate(copy, vector);
    copy.destroy();
    return update;
  };
  const opened = async () => {
    const room = await setup({
      granted: { edit: true, suggest: true, comment: true, decide: true },
    });
    await vi.waitFor(() =>
      expect(readContent(schema, room.observerDoc.get('content'))?.textContent).toContain(
        'Original',
      ),
    );
    return room;
  };

  // Each writer's type change replaces the block with one of the new type keeping its id; merged,
  // the room would hold both: the later one is refused as a conflict.
  it.skipIf(ROOM_LAYOUT !== 'tree')(
    'refuses the later of two type changes of one block as a conflict',
    async () => {
      const room = await opened();
      try {
        const a = retype(room.doc, 1);
        const b = retype(room.observerDoc, 2);
        Y.applyUpdate(room.doc, a);
        await room.provider.whenStored();
        const admitted = yjsToDocument(room.handle.snapshot(), { schema });
        Y.applyUpdate(room.observerDoc, b);
        await vi.waitFor(() => expect(room.observer.getState().refusedChanges).toBe(1));
        expect(room.observer.getState()).toMatchObject({ status: 'connected', refusal: null });
        expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(admitted);
      } finally {
        await room.close();
      }
    },
  );

  // In the flowing layout a type change sets the attributes of the block's marker, so two at once
  // merge attribute by attribute into one block: the room takes both (DOCE-COLLAB-6.10).
  it.skipIf(ROOM_LAYOUT !== 'flow')(
    'DOCE-COLLAB-6.10 takes both of two type changes of one block, leaving one block',
    async () => {
      const room = await opened();
      try {
        const a = retype(room.doc, 1);
        const b = retype(room.observerDoc, 2);
        Y.applyUpdate(room.doc, a);
        await room.provider.whenStored();
        Y.applyUpdate(room.observerDoc, b);
        await room.observer.whenStored();
        expect(room.observer.getState()).toMatchObject({ refusal: null, refusedChanges: 0 });
        expect(room.provider.getState()).toMatchObject({ refusal: null, refusedChanges: 0 });
        const stored = new Y.Doc();
        Y.applyUpdate(stored, room.handle.snapshot());
        const headings: ProseMirrorNode[] = [];
        readContent(schema, stored.get('content'))?.descendants((node) => {
          if (node.type.name === 'heading') headings.push(node);
        });
        stored.destroy();
        expect(headings.map((node) => node.textContent)).toEqual(['Original']);
        expect([1, 2]).toContain(headings[0]?.attrs.level);
      } finally {
        await room.close();
      }
    },
  );
});

describe('DOCE-COLLAB-7.5 ids in the drawn regions', () => {
  const decider = { edit: false, suggest: true, comment: true, decide: true };
  const withFootnote = (state: EditorState) => {
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (at < 0 && node.isText) at = pos + 2;
      return at < 0;
    });
    let next = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
    insertFootnote({ newId: () => 'n0000001' })(next, (tr) => {
      next = next.apply(tr);
    });
    return next;
  };
  // Marks the first node of `type` as a block of a suggestion that names `a0000001`, the body
  // paragraph's id, so a signature would name two nodes.
  const marking = (type: string) => (state: EditorState) => {
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === type) at = pos;
      return at < 0;
    });
    if (at < 0) throw new Error(`No ${type}.`);
    return state.apply(
      state.tr
        .setNodeAttribute(at, 'dataId', 'a0000001')
        .setNodeAttribute(at, 'suggestionSplitKind', 'insertion')
        .setNodeAttribute(at, 'suggestionSplitId', 'b0000001'),
    );
  };
  const editor = { edit: true, suggest: true, comment: true, decide: true };
  // A writer without edit rights may not change a region's attributes at all; an editor's copy of
  // a body block's id there is refused as one id on two nodes.
  it.each([
    ['footnote_entry', permissions, 'unauthorized-write'],
    ['footnote_entry', decider, 'unauthorized-write'],
    ['page_header', permissions, 'unauthorized-write'],
    ['page_header', decider, 'unauthorized-write'],
    ['footnote_entry', editor, 'conflict'],
    ['page_header', editor, 'conflict'],
  ] as const)(
    'refuses a %s marked with a body block’s id (%o): %s',
    async (type, granted, answer) => {
      const room = await setup({
        granted,
        pending: true,
        seeded: { file: file('Original'), change: withFootnote },
      });
      try {
        const before = yjsToDocument(room.handle.snapshot(), { schema });
        change(room.doc, marking(type), true);
        if (answer === 'conflict')
          await vi.waitFor(() => expect(room.provider.getState().refusedChanges).toBe(1));
        else await vi.waitFor(() => expect(room.provider.getState().refusal).toBe(answer));
        expect(yjsToDocument(room.handle.snapshot(), { schema })).toEqual(before);
      } finally {
        await room.close();
      }
    },
  );
});

describe('DOCE-COLLAB-6.9 DOCE-COLLAB-7.2 stored texts in a guarded room', () => {
  const editor = { edit: true, suggest: true, comment: true, decide: false };

  it('admits an editor’s stored texts, one shared attribute per key, and refuses a key that holds no text', async () => {
    const room = await setup({ granted: editor });
    try {
      const values = { 'document.name': 'Plan', other: 'Kept' };
      change(room.doc, (state) => state.apply(state.tr.setDocAttribute('values', values)));
      expect(await room.provider.whenStored()).toBe(true);
      expect(readContent(schema, room.observerDoc.get('content'))?.attrs.values).toEqual(values);
      room.doc.get('content').setAttr('values.other', 5);
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
      const stored = new Y.Doc();
      Y.applyUpdate(stored, room.handle.snapshot());
      expect(readContent(schema, stored.get('content'))?.attrs.values).toEqual(values);
    } finally {
      await room.close();
    }
  });

  it('refuses the stored texts held whole, as one attribute of the content type', async () => {
    const room = await setup({ granted: editor });
    try {
      const values = { 'document.name': 'Plan', other: 'Kept' };
      change(room.doc, (state) => state.apply(state.tr.setDocAttribute('values', values)));
      expect(await room.provider.whenStored()).toBe(true);
      room.doc.get('content').setAttr('values', { 'document.name': 'Whole' });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
      const stored = new Y.Doc();
      Y.applyUpdate(stored, room.handle.snapshot());
      expect(stored.get('content').getAttr('values')).toBeUndefined();
      expect(readContent(schema, stored.get('content'))?.attrs.values).toEqual(values);
    } finally {
      await room.close();
    }
  });
});

// A room whose template block holds what another writer's editor rendered (DOCE-TEMPLATES-9.1).
const templateFile: DocumentFile = {
  formatVersion: 1,
  template: null,
  values: { 'document.name': 'Plan' },
  sections: [
    {
      name: null,
      content: [
        {
          type: 'templateBlock',
          attrs: { id: 'b0000001', source: '<p>{{document.name}}</p>' },
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'a0000003', author: 'other' },
              content: [{ type: 'text', text: 'Plan' }],
            },
          ],
        },
      ],
    },
  ],
};

// A change of the stored text with the render an editor appends to it, as `renderTemplateBlocks`
// writes it: the block's blocks replaced by its markup's, with the ids its id and places make.
const renderName = (name: string) => (state: EditorState) => {
  const tr = state.tr.setDocAttribute('values', { 'document.name': name });
  tr.doc.descendants((node, pos) => {
    if (node.type.name !== 'dynamic_template') return true;
    const rendered = schema.nodes.paragraph?.create(null, schema.text(name));
    if (!rendered) throw new Error('Missing paragraph.');
    tr.replaceWith(
      pos + 1,
      pos + node.nodeSize - 1,
      identifyOutput('b0000001', Fragment.from(rendered)),
    );
    return false;
  });
  return state.apply(tr);
};

it('DOCE-COLLAB-7.2 DOCE-TEMPLATES-9.1 takes a direct editor’s render over blocks another writer’s editor rendered, and refuses it from a suggester', async () => {
  const granted = { edit: true, suggest: true, comment: true, decide: true };
  const editor = await setup({ granted, seeded: { file: templateFile } });
  try {
    change(editor.doc, renderName('Notes'));
    await editor.provider.whenStored();
    expect(editor.provider.getState().refusal).toBeNull();
    const stored = yjsToDocument(editor.handle.snapshot(), { schema });
    expect(stored?.values).toEqual({ 'document.name': 'Notes' });
    expect(stored?.sections[0]?.content?.[0]?.content?.[0]).toMatchObject({
      type: 'paragraph',
      content: [{ type: 'text', text: 'Notes' }],
    });
  } finally {
    await editor.close();
  }
  // A suggester's editor renders nothing (`enabled` is false), and the room refuses a render.
  const suggester = await setup({ seeded: { file: templateFile } });
  try {
    const before = yjsToDocument(suggester.handle.snapshot(), { schema });
    change(suggester.doc, renderName('Notes'));
    await suggester.provider.whenStored();
    expect(suggester.provider.getState().refusal).toBe('unauthorized-write');
    expect(yjsToDocument(suggester.handle.snapshot(), { schema })).toEqual(before);
  } finally {
    await suggester.close();
  }
});

describe('DOCE-SUGGESTIONS-4.6 DOCE-COLLAB-7.2 two writers’ formatting in a guarded room', () => {
  const { strong } = schema.marks;
  const formatChange = schema.marks.format_change;
  // The range of the seeded word "Original".
  const word = (doc: ProseMirrorNode) => {
    let from = 0;
    doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Original') from = pos;
    });
    return { from, to: from + 'Original'.length };
  };
  // Grace's suggested bold on the room's text, seeded before the writer joins.
  const graceBold = (state: EditorState) => {
    const { from, to } = word(state.doc);
    if (!strong) throw new Error('No bold.');
    const tr = suggestTransaction(state.tr.addMark(from, to, strong.create()), state, {
      author: 'grace',
      newId: () => 'f0000001',
    });
    if (!tr) throw new Error('Unsupported proposal.');
    return state.apply(tr);
  };
  const formatChanges = (doc: Y.Doc) => {
    const held = readContent(schema, doc.get('content'));
    const found: string[] = [];
    held?.descendants((node) => {
      for (const mark of node.marks)
        if (mark.type === formatChange)
          found.push(`${String(mark.attrs.dataAuthor)}${JSON.stringify(mark.attrs.changed)}`);
    });
    return found;
  };
  const seeded = { file: file('Original'), change: graceBold };

  // The writer's suggestion of a mark over the word, as their editor records it.
  const suggestMark = (mark: Mark, author: string, id: string) => (state: EditorState) => {
    const { from, to } = word(state.doc);
    const step = mark.isInSet(state.doc.nodeAt(from)?.marks ?? [])
      ? state.tr.removeMark(from, to, mark.type)
      : state.tr.addMark(from, to, mark);
    const tr = suggestTransaction(step, state, { author, newId: () => id });
    if (!tr) throw new Error('Unsupported proposal.');
    return state.apply(tr);
  };
  const italic = () => schema.mark('em');
  const bold = () => schema.mark('strong');

  for (const [name, mark, expected] of [
    ['italic beside', italic, ['grace["strong"]', 'writer["em"]']],
    ['unbolding over', bold, ['grace["strong"]', 'writer["strong"]']],
  ] as const) {
    it(`admits a suggest-only writer’s ${name} another writer’s suggested bold`, async () => {
      const room = await setup({ seeded });
      try {
        change(room.doc, suggestMark(mark(), 'writer', 'f0000002'));
        await room.provider.whenStored();
        expect(room.provider.getState().refusal).toBeNull();
        expect(formatChanges(room.snapshot())).toEqual(expected);
      } finally {
        await room.close();
      }
    });
  }

  it('relinks a third writer’s change only for a reader who may decide the one under it', () => {
    let state = EditorState.create({ doc: readDocumentFile(file('Original'), schema).doc });
    state = graceBold(state);
    state = suggestMark(bold(), 'ada', 'f0000002')(state);
    state = suggestMark(bold(), 'bob', 'f0000004')(state);
    const rejectAda = (from: EditorState) => {
      let doc = from.doc;
      decideWithPolicy(
        { me: 'carol', canDecide: true },
        'reject',
        new Set(['f0000002']),
      )(from, (tr) => {
        doc = tr.doc;
      });
      return doc;
    };
    const decided = rejectAda(state);
    const decide = { ...permissions, decide: true };
    const check = (actor: string, granted: typeof permissions) =>
      checkDocumentChange({ before: state.doc, after: decided, actor, permissions: granted });
    expect(check('carol', decide)).toBe(true);
    expect(check('carol', { ...decide, edit: true })).toBe(true);
    // Ada may withdraw her own, but not Bob's, which goes with it.
    expect(check('ada', permissions)).toBe(false);
    // Nobody but a decision rewrites what Bob's change recorded.
    const { from, to } = word(state.doc);
    const bobs = state.doc.nodeAt(from)?.marks.find((mark) => mark.attrs.dataAuthor === 'bob');
    if (!bobs || !formatChange) throw new Error('No change of Bob’s.');
    const forged = state.tr
      .removeMark(from, to, bobs)
      .addMark(
        from,
        to,
        formatChange.create({ ...bobs.attrs, before: [{ type: 'strong', attrs: {} }] }),
      ).doc;
    expect(
      checkDocumentChange({ before: state.doc, after: forged, actor: 'ada', permissions: decide }),
    ).toBe(false);
  });

  const raw: Record<string, (state: EditorState) => EditorState> = {
    'removes it, keeping the bold': (state) => {
      const { from, to } = word(state.doc);
      return formatChange ? state.apply(state.tr.removeMark(from, to, formatChange)) : state;
    },
    'unbolds it and drops it': (state) => {
      const { from, to } = word(state.doc);
      if (!formatChange || !strong) return state;
      return state.apply(state.tr.removeMark(from, to, formatChange).removeMark(from, to, strong));
    },
    'takes it over under the writer’s name': (state) => {
      const { from, to } = word(state.doc);
      const graces = formatChange?.isInSet(state.doc.nodeAt(from)?.marks ?? []);
      if (!formatChange || !graces) return state;
      const taken = formatChange.create({ ...graces.attrs, dataAuthor: 'writer' });
      return state.apply(state.tr.removeMark(from, to, graces).addMark(from, to, taken));
    },
    'unbolds it in a format change of the writer’s own beside it, over nothing': (state) => {
      const { from, to } = word(state.doc);
      if (!formatChange || !strong) return state;
      const own = formatChange.create({
        dataId: 'f0000002',
        dataAuthor: 'writer',
        before: [{ type: 'strong', attrs: {} }],
        changed: ['strong'],
      });
      return state.apply(state.tr.removeMark(from, to, strong).addMark(from, to, own));
    },
  };
  for (const [name, action] of Object.entries(raw)) {
    it(`refuses a suggest-only writer’s change that ${name}`, async () => {
      const room = await setup({ seeded });
      try {
        change(room.doc, action);
        await room.provider.whenStored();
        expect(room.provider.getState().refusal).toBe('unauthorized-write');
        expect(formatChanges(room.snapshot())).toEqual(['grace["strong"]']);
      } finally {
        await room.close();
      }
    });
  }

  it('refuses an editor’s rewrite of what another writer’s format change recorded, and admits their direct bold', async () => {
    const editor = { ...permissions, edit: true };
    const room = await setup({ seeded, granted: editor });
    try {
      change(room.doc, (state) => {
        const { from, to } = word(state.doc);
        const graces = formatChange?.isInSet(state.doc.nodeAt(from)?.marks ?? []);
        if (!formatChange || !graces) return state;
        const rewritten = formatChange.create({
          ...graces.attrs,
          before: [{ type: 'strong', attrs: {} }],
        });
        return state.apply(state.tr.removeMark(from, to, graces).addMark(from, to, rewritten));
      });
      await room.provider.whenStored();
      expect(room.provider.getState().refusal).toBe('unauthorized-write');
      expect(formatChanges(room.snapshot())).toEqual(['grace["strong"]']);
    } finally {
      await room.close();
    }
    const direct = await setup({ seeded, granted: editor });
    try {
      change(direct.doc, (state) => {
        const { from, to } = word(state.doc);
        const em = schema.marks.em;
        return em ? state.apply(state.tr.addMark(from, to, em.create())) : state;
      });
      await direct.provider.whenStored();
      expect(direct.provider.getState().refusal).toBeNull();
    } finally {
      await direct.close();
    }
  });

  it('DOCE-COLLAB-6.6 admits a suggested heading, refuses re-attributing its record, and admits a decider’s rejection of it', () => {
    const heading = schema.nodes.heading;
    if (!heading) throw new Error('No heading.');
    let state = EditorState.create({ doc: readDocumentFile(file('Original'), schema).doc });
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, word(state.doc).from)),
    );
    const plain = state.doc;
    setTextblockType(heading, { level: 2 })(state, (tr) => {
      const proposal = suggestTransaction(tr, state, { author: 'grace', newId: () => 'f0000003' });
      if (!proposal) throw new Error('Unsupported proposal.');
      state = state.apply(proposal);
    });
    const pos = word(state.doc).from - 1;
    expect(state.doc.nodeAt(pos)?.type).toBe(heading);
    expect(
      checkDocumentChange({ before: plain, after: state.doc, actor: 'grace', permissions }),
    ).toBe(true);
    const record = state.doc.nodeAt(pos)?.attrs.suggestionFormat as Record<string, unknown>;
    const taken = state.tr.setNodeAttribute(pos, 'suggestionFormat', {
      ...record,
      author: 'writer',
    }).doc;
    expect(
      checkDocumentChange({ before: state.doc, after: taken, actor: 'writer', permissions }),
    ).toBe(false);
    let decided = state.doc;
    rejectAllSuggestions(state, (tr) => {
      decided = tr.doc;
    });
    expect(decided.nodeAt(pos)?.type.name).toBe('paragraph');
    const decide = { ...permissions, decide: true };
    expect(
      checkDocumentChange({ before: state.doc, after: decided, actor: 'writer', permissions }),
    ).toBe(false);
    expect(
      checkDocumentChange({
        before: state.doc,
        after: decided,
        actor: 'writer',
        permissions: decide,
      }),
    ).toBe(true);
  });
});

describe('DOCE-SUGGESTIONS-1.11 DOCE-COLLAB-7.2 Select All while suggesting in a guarded room', () => {
  const seeded = () => {
    const stored: DocumentFile = {
      formatVersion: 1,
      template: null,
      sections: [
        {
          name: null,
          content: ['Alpha one.', 'Beta two.', 'Gamma three.'].map((words, index) => ({
            type: 'paragraph',
            attrs: { id: `b000000${String(index)}` },
            content: [{ type: 'text', text: words }],
          })),
        },
      ],
    };
    return readDocumentFile(stored, schema).doc;
  };
  const writer = { edit: false, suggest: true, comment: false, decide: false };
  const decider = { edit: false, suggest: false, comment: false, decide: true };

  it('admits typing over everything as the writer’s suggestion, and a decider’s decision on it', () => {
    const before = seeded();
    const state = EditorState.create({ doc: before });
    const all = createBodySelection(before);
    if (!all) throw new Error('The document should have a body.');
    const typed = state.tr.setSelection(all).replaceSelectionWith(schema.text('Z'));
    const suggested = suggestTransaction(typed, state, {
      author: 'writer',
      newId: () => 's0000001',
    });
    if (!suggested) throw new Error('Typing over everything should be suggested.');
    assignElementIds(suggested, { newId: () => 'b0000009' });
    const after = suggested.doc;
    expect(checkDocumentChange({ before, after, actor: 'writer', permissions: writer })).toBe(true);
    expect(checkDocumentChange({ before, after, actor: 'reader', permissions: writer })).toBe(
      false,
    );
    for (const command of [acceptAllSuggestions, rejectAllSuggestions]) {
      const pending = EditorState.create({ doc: after });
      let decided = pending.tr;
      command(pending, (tr) => (decided = tr));
      expect(
        checkDocumentChange({
          before: after,
          after: decided.doc,
          actor: 'grace',
          permissions: decider,
        }),
      ).toBe(true);
    }
  });
});

describe('DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.15 what stays refused around another writer’s suggestion', () => {
  const editOnly = { edit: true, suggest: true, comment: true, decide: false };
  const decides = { ...editOnly, decide: true };
  const seededText = 'alpha beta gamma';
  const at = (doc: ProseMirrorNode, value: string) => positionOf(doc, value);
  // Grace's suggested "GRACE " before "beta", seeded before the writer joins.
  const graceInsertion = (state: EditorState) => {
    const typed = state.tr.insertText('GRACE ', at(state.doc, 'beta'));
    const tr = suggestTransaction(typed, state, { author: 'grace', newId: () => 'c0000001' });
    if (!tr) throw new Error('Unsupported proposal.');
    return state.apply(tr);
  };
  const seeded = { file: file(seededText), change: graceInsertion };
  const insertionOf = (doc: ProseMirrorNode) => {
    const mark = doc.nodeAt(at(doc, 'GRACE'))?.marks.find((each) => each.type.name === 'insertion');
    if (!mark) throw new Error('No insertion.');
    return mark;
  };
  // Text the writer types at a place, carrying the given marks.
  const typedAt =
    (place: (doc: ProseMirrorNode) => number, marks: (doc: ProseMirrorNode) => readonly Mark[]) =>
    (state: EditorState) =>
      state.apply(state.tr.insert(place(state.doc), schema.text('N', marks(state.doc))));
  const insideGrace = (doc: ProseMirrorNode) => at(doc, 'GRACE') + 2;
  const afterGrace = (doc: ProseMirrorNode) => at(doc, 'beta');
  const textOf = (doc: Y.Doc) => readContent(schema, doc.get('content'))?.textContent;

  it('admits plain text typed right after it from a writer who may edit, not that text added to it', async () => {
    const plain = await setup({ seeded, granted: editOnly });
    try {
      change(
        plain.doc,
        typedAt(afterGrace, () => []),
        true,
      );
      await plain.provider.whenStored();
      expect(plain.provider.getState().refusal).toBeNull();
      expect(textOf(plain.snapshot())).toBe('alpha GRACE Nbeta gamma');
    } finally {
      await plain.close();
    }
    for (const place of [afterGrace, insideGrace]) {
      const stretched = await setup({ seeded, granted: editOnly });
      try {
        change(
          stretched.doc,
          typedAt(place, (doc) => [insertionOf(doc)]),
          true,
        );
        await stretched.provider.whenStored();
        expect(stretched.provider.getState().refusal).toBe('unauthorized-write');
        expect(textOf(stretched.snapshot())).toBe('alpha GRACE beta gamma');
      } finally {
        await stretched.close();
      }
    }
  });

  it('admits a writer who may edit and decide changing it in its writer’s name, and nothing more', async () => {
    const inside = await setup({ seeded, granted: decides });
    try {
      change(
        inside.doc,
        typedAt(insideGrace, (doc) => [insertionOf(doc)]),
        true,
      );
      await inside.provider.whenStored();
      expect(inside.provider.getState().refusal).toBeNull();
      const held = readContent(schema, inside.snapshot().get('content'));
      expect(held && listSuggestions(held)).toMatchObject([
        { author: 'grace', inserted: 'GRNACE ' },
      ]);
    } finally {
      await inside.close();
    }
    const forged = {
      // A new suggestion in grace's name.
      'suggests in another writer’s name': (doc: ProseMirrorNode) => [
        insertionOf(doc).type.create({ ...insertionOf(doc).attrs, dataId: 'c0000009' }),
      ],
      // Grace's suggestion given to the writer.
      'takes another writer’s suggestion as their own': (doc: ProseMirrorNode) => [
        insertionOf(doc).type.create({ ...insertionOf(doc).attrs, dataAuthor: 'writer' }),
      ],
    };
    for (const [name, marks] of Object.entries(forged)) {
      const room = await setup({ seeded, granted: decides });
      try {
        change(room.doc, typedAt(afterGrace, marks), true);
        await room.provider.whenStored();
        expect(room.provider.getState().refusal, name).toBe('unauthorized-write');
      } finally {
        await room.close();
      }
    }
  });

  it('refuses a writer who may decide laying another writer’s suggestion on text the room held', async () => {
    // Taking "GR" out of grace's insertion and laying it on the "be" beside it keeps her run and
    // its size, yet puts text the room held under her name.
    const moved = await setup({ seeded, granted: decides });
    try {
      forgeChange(moved.doc, (state) => {
        const mark = insertionOf(state.doc);
        const grace = at(state.doc, 'GRACE');
        const beta = at(state.doc, 'beta');
        return state.apply(
          state.tr.removeMark(grace, grace + 2, mark).addMark(beta, beta + 2, mark),
        );
      });
      await moved.provider.whenStored();
      expect(moved.provider.getState().refusal).toBe('unauthorized-write');
      const held = readContent(schema, moved.snapshot().get('content'));
      expect(held && listSuggestions(held)).toMatchObject([
        { author: 'grace', inserted: 'GRACE ' },
      ]);
    } finally {
      await moved.close();
    }
    // Taking part of it away alone is a decision on it, which such a writer may make.
    const taken = await setup({ seeded, granted: decides });
    try {
      change(
        taken.doc,
        (state) => {
          const grace = at(state.doc, 'GRACE');
          return state.apply(state.tr.removeMark(grace, grace + 2, insertionOf(state.doc)));
        },
        true,
      );
      await taken.provider.whenStored();
      expect(taken.provider.getState().refusal).toBeNull();
    } finally {
      await taken.close();
    }
  });

  // Grace's own suggested "MINE " before "alpha", and lin's before "gamma", in one document.
  const twoWriters = () => {
    let state = suggestingState([
      { type: 'paragraph', content: [{ type: 'text', text: seededText }] },
    ]);
    state = suggestBy(selectAt(state, at(state.doc, 'alpha')), typing('MINE '), 'grace');
    state = suggestBy(selectAt(state, at(state.doc, 'gamma')), typing('LIN '), 'lin');
    return state;
  };
  const strong = () => schema.mark('strong');
  const suggester = { edit: false, suggest: true, comment: true, decide: false };

  it('admits a suggester’s formatting on their own suggested text only', () => {
    const state = twoWriters();
    const before = state.doc;
    const bolded = (value: string, length: number) =>
      state.tr.addMark(at(before, value), at(before, value) + length, strong()).doc;
    const check = (after: ProseMirrorNode) =>
      checkDocumentChange({ before, after, actor: 'grace', permissions: suggester });
    expect(check(bolded('MINE', 4))).toBe(true);
    expect(check(bolded('LIN', 3))).toBe(false);
    expect(check(bolded('alpha', 5))).toBe(false);
    // A format record in another writer's name on the suggester's own text.
    let recorded = suggestBy(
      selectAt(state, at(before, 'beta'), at(before, 'beta') + 4),
      (each, dispatch) => {
        dispatch?.(each.tr.addMark(each.selection.from, each.selection.to, strong()));
        return true;
      },
      'lin',
    );
    const record = recorded.doc
      .nodeAt(at(recorded.doc, 'beta'))
      ?.marks.find((mark) => mark.type.name === 'format_change');
    if (!record) throw new Error('No format record.');
    recorded = EditorState.create({ doc: recorded.doc });
    const forged = record.type.create({ ...record.attrs, dataId: 'f0000099' });
    const mine = at(recorded.doc, 'MINE');
    const after = recorded.tr.addMark(mine, mine + 4, strong()).addMark(mine, mine + 4, forged).doc;
    expect(
      checkDocumentChange({ before: recorded.doc, after, actor: 'grace', permissions: suggester }),
    ).toBe(false);
  });

  it('admits a writer who may decide spreading another writer’s suggestion only to text typed in or beside it', () => {
    let state = suggestBy(
      selectAt(
        twoWriters(),
        positionOf(twoWriters().doc, 'gamma'),
        positionOf(twoWriters().doc, 'gamma') + 5,
      ),
      (each, dispatch) => {
        dispatch?.(each.tr.deleteSelection());
        return true;
      },
      'grace',
    );
    state = EditorState.create({ doc: state.doc });
    const before = state.doc;
    const markOf = (value: string, name: string) => {
      const mark = before.nodeAt(at(before, value))?.marks.find((each) => each.type.name === name);
      if (!mark) throw new Error(`No ${name} on ${value}.`);
      return mark;
    };
    const graceInserts = markOf('MINE', 'insertion');
    const graceDeletes = markOf('gamma', 'deletion');
    const check = (after: ProseMirrorNode) =>
      checkDocumentChange({ before, after, actor: 'ada', permissions: decides });
    const typed = (pos: number, mark: Mark) => state.tr.insert(pos, schema.text('Z', [mark])).doc;
    const laid = (value: string, mark: Mark) =>
      state.tr.addMark(at(before, value), at(before, value) + value.length, mark).doc;
    // Typed inside or right beside grace's insertion, it stays hers.
    expect(check(typed(at(before, 'MINE') + 2, graceInserts))).toBe(true);
    expect(check(typed(at(before, 'alpha'), graceInserts))).toBe(true);
    // Elsewhere, or laid over text she never touched, it would put words under her name.
    expect(check(typed(at(before, 'beta'), graceInserts))).toBe(false);
    expect(check(laid('beta', graceInserts))).toBe(false);
    expect(check(laid('alpha', graceInserts))).toBe(false);
    // Her deletion spreads to nothing: not to typed text, not over other text.
    expect(check(typed(at(before, 'gamma') + 2, graceDeletes))).toBe(false);
    expect(check(laid('beta', graceDeletes))).toBe(false);
  });

  // Lin's suggested split of "alpha beta gamma" before "gamma": a break the second block records.
  const linSplit = () => {
    let state = suggestingState([
      { type: 'paragraph', content: [{ type: 'text', text: seededText }] },
    ]);
    state = suggestBy(
      selectAt(state, at(state.doc, 'gamma')),
      (each, dispatch) => {
        dispatch?.(each.tr.split(each.selection.from));
        return true;
      },
      'lin',
    );
    return state;
  };
  // The document's text blocks with their positions.
  const blocksAt = (doc: ProseMirrorNode) => {
    const found: { node: ProseMirrorNode; pos: number }[] = [];
    doc.descendants((node, pos) => {
      if (node.isTextblock) found.push({ node, pos });
      return !node.isTextblock;
    });
    return found;
  };
  const brokenBlock = (doc: ProseMirrorNode) =>
    blocksAt(doc).find(({ node }) => node.attrs.suggestionBreak)?.pos ?? -1;

  it('refuses giving another writer’s suggested break to someone else, or a new one in their name', () => {
    const before = linSplit().doc;
    const pos = brokenBlock(before);
    expect(pos).toBeGreaterThanOrEqual(0);
    const block = before.nodeAt(pos);
    if (!block) throw new Error('No block after the break.');
    const record = block.attrs.suggestionBreak as Record<string, unknown>;
    const state = EditorState.create({ doc: before });
    const taken = state.tr.setNodeAttribute(pos, 'suggestionBreak', {
      ...record,
      author: 'grace',
    }).doc;
    const last = blocksAt(before).at(-1);
    if (!last) throw new Error('No blocks.');
    const added = state.tr.split(last.pos + 2, 1, [
      {
        type: block.type,
        attrs: { ...block.attrs, dataId: null, suggestionBreak: { ...record, id: 'c0000099' } },
      },
    ]).doc;
    for (const [actor, permissions] of [
      ['grace', suggester],
      ['ada', decides],
    ] as const) {
      expect(checkDocumentChange({ before, after: taken, actor, permissions })).toBe(false);
      expect(checkDocumentChange({ before, after: added, actor, permissions })).toBe(false);
    }
  });

  it('DOCE-SUGGESTIONS-1.4 admits a suggester’s Enter inside another writer’s pending insertion or deletion', () => {
    const split: Command = (each, dispatch) => {
      dispatch?.(each.tr.split(each.selection.from));
      return true;
    };
    const seed = suggestingState([
      { type: 'paragraph', content: [{ type: 'text', text: seededText }] },
    ]);
    const inserted = suggestBy(selectAt(seed, at(seed.doc, 'gamma')), typing('LL'), 'lin');
    const deleted = suggestBy(
      selectAt(seed, at(seed.doc, 'gamma'), at(seed.doc, 'gamma') + 5),
      (each, dispatch) => {
        dispatch?.(each.tr.deleteSelection());
        return true;
      },
      'lin',
    );
    for (const [before, inside] of [
      [inserted.doc, at(inserted.doc, 'LL') + 1],
      [deleted.doc, at(deleted.doc, 'gamma') + 2],
    ] as const) {
      const after = suggestBy(
        selectAt(EditorState.create({ doc: before }), inside),
        split,
        'grace',
      );
      // Grace's break stands inside lin's suggestion, which reads the same, each word once.
      expect(blocksOf(after.doc)).toHaveLength(2);
      expect(
        checkDocumentChange({ before, after: after.doc, actor: 'grace', permissions: suggester }),
      ).toBe(true);
    }
  });

  it('DOCE-SUGGESTIONS-1.4 reads a line feed of another writer’s suggested text as its text', () => {
    // Code blocks take no marks, but nothing keeps a line feed out of a text a suggestion marks: only
    // the breaks between blocks are left out of what it reads.
    const lin = { type: 'insertion', attrs: { id: 'c0000042', author: 'lin' } };
    const before = suggestingState([
      { type: 'paragraph', content: [{ type: 'text', text: 'one\ntwo', marks: [lin] }] },
    ]).doc;
    const feed = at(before, 'one') + 3;
    const after = EditorState.create({ doc: before }).tr.delete(feed, feed + 1).doc;
    const signature = (doc: ProseMirrorNode) =>
      readGuardProposals(doc).byId.get('c0000042')?.signature;
    expect(signature(after)).not.toBe(signature(before));
    expect(checkDocumentChange({ before, after, actor: 'grace', permissions: suggester })).toBe(
      false,
    );
  });

  it('refuses a suggester rewriting another writer’s suggested break as their own', () => {
    const before = linSplit().doc;
    const pos = brokenBlock(before);
    const state = EditorState.create({ doc: before });
    const rewritten = (change: string) =>
      state.tr.setNodeAttribute(pos, 'suggestionBreak', {
        change,
        id: 'c0000077',
        author: 'grace',
      }).doc;
    // Lin's break added, taken over as grace's, or turned into grace's break taken away: the walk
    // reads lin's break cleared, a decision, beside grace's proposal, and the guard refuses it.
    for (const change of ['insert', 'delete']) {
      const read = readContentChange(before, rewritten(change));
      expect([...read.needs]).toContain('decide');
      expect(read.proposed).toEqual(new Set(['grace']));
      expect(
        checkDocumentChange({
          before,
          after: rewritten(change),
          actor: 'grace',
          permissions: suggester,
        }),
      ).toBe(false);
    }
  });

  it('refuses a suggester moving a paragraph in among the blocks their pending join takes in', () => {
    let state = suggestingState(
      ['First words.', 'Second words.', 'Third words.'].map((value) => ({
        type: 'paragraph',
        content: [{ type: 'text', text: value }],
      })),
    );
    state = suggestBy(
      state,
      (each, dispatch) => {
        dispatch?.(each.tr.delete(at(each.doc, 'First words.') + 12, at(each.doc, 'Second')));
        return true;
      },
      'grace',
    );
    const before = state.doc;
    expect(blocksOf(before)).toEqual(['-:First words.', '¶-:Second words.', '-:Third words.']);
    const [first, second, third] = blocksAt(before);
    if (!first || !second || !third) throw new Error('Three blocks expected.');
    const moved = (to: number) => {
      const tr = EditorState.create({ doc: before }).tr;
      tr.delete(third.pos, third.pos + third.node.nodeSize).insert(to, third.node);
      return tr.doc;
    };
    for (const to of [first.pos, second.pos]) {
      expect(
        checkDocumentChange({ before, after: moved(to), actor: 'grace', permissions: suggester }),
      ).toBe(false);
    }
  });
});
