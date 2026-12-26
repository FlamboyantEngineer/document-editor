// @vitest-environment node
// Undoing a decision on another writer's suggestion in a guarded room (DOCE-COLLAB-7.7): the room
// takes the suggestion back as it was, both readers' documents stay equal, and nobody is cut off.
import {
  createRoomProvider,
  type RoomProvider,
} from '@flamboyantengineer/collaboration-tools/client';
import {
  createMemoryPersistence,
  createRoomServer,
} from '@flamboyantengineer/collaboration-tools/server';
import { connectToServer } from '@flamboyantengineer/collaboration-tools/testing';
import { applyUpdate, Doc, encodeStateAsUpdate, type UndoManager } from '@y/y';
import type { Node } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type HeadlessEditor,
  headlessEditor,
  readFixture,
  sharedDocument,
  undoManagerOf,
} from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { linkSuggestionThread } from '../engine/comments.js';
import { assignElementIds } from '../engine/element-ids.js';
import {
  decideSuggestions,
  listSuggestions,
  type SuggestionDecision,
} from '../engine/suggestion-decisions.js';
import { suggestTransaction } from '../engine/suggestions.js';
import type { DocumentFile } from '../model/index.js';
import { encodeRoomDocument } from './convert.js';
import type { GuardPermissions } from './guard-comments.js';
import { checkDocumentChange } from './guard-content.js';
import { createGuardDecisions } from './guard-decisions.js';
import { createRoomChangeGuard } from './room-change-guard.js';

const WRITER: GuardPermissions = { edit: true, suggest: true, comment: true, decide: true };
const DECIDER: GuardPermissions = { edit: false, suggest: false, comment: true, decide: true };
const RIGHTS = new Map<string, GuardPermissions>([
  ['ada', WRITER],
  ['grace', WRITER],
  ['dora', DECIDER],
]);
const TEXT = 'The operator acknowledges each alarm.';
const NEXT = 'The panel shows every fault.';

const file: DocumentFile = {
  formatVersion: 1,
  template: null,
  sections: [
    {
      name: null,
      content: [
        { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text: TEXT }] },
        { type: 'paragraph', attrs: { id: 'a0000002' }, content: [{ type: 'text', text: NEXT }] },
      ],
    },
  ],
};

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface Reader {
  readonly provider: RoomProvider;
  readonly editor: HeadlessEditor;
  readonly undo: UndoManager;
  run(make: (state: EditorState) => Transaction | null): void;
}

/** A guarded room holding the paragraph, and a way for each reader to join it with an editor. */
function openGuardedRoom() {
  const server = createRoomServer({
    storeDebounceMs: 0,
    host: {
      persistence: createMemoryPersistence(),
      auth: {
        admit: ({ token }) =>
          Promise.resolve({
            ok: true,
            actor: { id: token ?? 'nobody' },
            access: 'read-write',
            capabilities: [],
          }),
      },
      permissions: {
        rulesFor: () => ({
          verifyEvery: 1,
          openGuard: (shadow) =>
            createRoomChangeGuard(shadow, {
              schema,
              permissions: (actor) =>
                RIGHTS.get(actor.id) ?? {
                  edit: false,
                  suggest: false,
                  comment: false,
                  decide: false,
                },
            }),
        }),
      },
      seeds: {
        seed: () => {
          const seed = new Doc();
          applyUpdate(seed, encodeRoomDocument(file, { schema }));
          return Promise.resolve(encodeStateAsUpdate(seed));
        },
      },
    },
  });
  cleanups.push(() => server.close());
  const { createSocket } = connectToServer(server);
  return async (name: string): Promise<Reader> => {
    const doc = new Doc();
    const provider = createRoomProvider({
      endpoint: 'ws://in-process.test/rooms',
      room: 'decisions',
      doc,
      getToken: () => name,
      createSocket,
    });
    cleanups.push(() => provider.destroy());
    await vi.waitFor(() => expect(provider.getState()).toMatchObject({ synced: true }));
    const editor = headlessEditor(readFixture(file), { doc });
    cleanups.push(() => editor.destroy());
    const run = (make: (state: EditorState) => Transaction | null) => {
      const tr = make(editor.state);
      if (!tr) throw new Error('The change was refused.');
      // As the editor's element-id plugin names a block a split makes, in the same change.
      assignElementIds(tr, { author: name });
      editor.dispatch(tr);
    };
    return { provider, editor, undo: undoManagerOf(editor), run };
  };
}

// Where a text starts in a document.
function at(doc: Node, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    const index = node.isText ? (node.text ?? '').indexOf(text) : -1;
    if (found < 0 && index >= 0) found = pos + index;
    return found < 0;
  });
  return found;
}

const suggestions = {
  insertion: (state: EditorState) => {
    const typed = state.tr.insertText(' at once', at(state.doc, '.'));
    return suggestTransaction(typed, state, { author: 'ada', newId: () => 'b0000001' });
  },
  formatting: (state: EditorState) => {
    const from = at(state.doc, 'operator');
    const strong = schema.mark('strong');
    const typed = state.tr.addMark(from, from + 'operator'.length, strong);
    return suggestTransaction(typed, state, { author: 'ada', newId: () => 'b0000001' });
  },
  split: (state: EditorState) => {
    const typed = state.tr.split(at(state.doc, 'acknowledges'));
    return suggestTransaction(typed, state, { author: 'ada', newId: () => 'b0000001' });
  },
  join: (state: EditorState) => {
    const typed = state.tr.join(at(state.doc, 'The panel') - 1);
    return suggestTransaction(typed, state, { author: 'ada', newId: () => 'b0000001' });
  },
  deletion: (state: EditorState) => {
    const from = at(state.doc, 'each ');
    const typed = state.tr.delete(from, from + 'each '.length);
    return suggestTransaction(typed, state, { author: 'ada', newId: () => 'b0000001' });
  },
};

// Every reader's change has reached the room, been admitted, and come back to the others.
async function settled(...readers: Reader[]) {
  for (const reader of readers) await reader.provider.whenStored();
  await vi.waitFor(() => {
    const docs = readers.map((reader) => sharedDocument(reader.provider.doc));
    for (const doc of docs) expect(doc?.eq(expectPresent(docs[0]))).toBe(true);
  });
  for (const reader of readers) expect(reader.provider.getState().refusal).toBeNull();
}

const pending = (reader: Reader) =>
  listSuggestions(expectPresent(sharedDocument(reader.provider.doc))).map((each) => each.id);

describe('DOCE-COLLAB-7.7 a decision on another writer’s suggestion taken back in a guarded room', () => {
  const cases = (['insertion', 'deletion', 'formatting', 'split', 'join'] as const)
    .flatMap((kind) => (['accept', 'reject'] as const).map((decision) => ({ kind, decision })))
    .flatMap((each) => (['grace', 'dora'] as const).map((decider) => ({ ...each, decider })));
  it.each(cases)(
    'undoes and redoes $decider’s $decision of a suggested $kind, both documents equal',
    async ({ kind, decision, decider }) => {
      const join = openGuardedRoom();
      const ada = await join('ada');
      const other = await join(decider);
      ada.run(suggestions[kind]);
      await settled(ada, other);
      const ids = pending(other);
      expect(ids).toHaveLength(1);
      other.run((state) => decide(state, decision, ids));
      await settled(ada, other);
      expect(pending(ada)).toEqual([]);
      other.undo.undo();
      await settled(ada, other);
      expect(pending(ada)).toEqual(ids);
      other.undo.redo();
      await settled(ada, other);
      expect(pending(ada)).toEqual([]);
    },
  );

  it.each(['accept', 'reject'] as const)(
    'DOCE-SUGGESTIONS-1.4 DOCE-COLLAB-7.2 undoes and redoes a %s of a split that carries another writer’s suggestion',
    async (decision) => {
      const join = openGuardedRoom();
      const ada = await join('ada');
      const grace = await join('grace');
      const dora = await join('dora');
      grace.run((state) => {
        const typed = state.tr.insertText(' at once', at(state.doc, '.'));
        return suggestTransaction(typed, state, { author: 'grace', newId: () => 'b0000002' });
      });
      await settled(ada, grace, dora);
      ada.run(suggestions.split);
      await settled(ada, grace, dora);
      // Ada may edit: her split copies Grace's suggestion into its halves and is admitted.
      const split = expectPresent(sharedDocument(ada.provider.doc));
      dora.run((state) => decide(state, decision));
      await settled(ada, grace, dora);
      expect(pending(ada)).toEqual(['b0000002']);
      dora.undo.undo();
      await settled(ada, grace, dora);
      expect(sharedDocument(ada.provider.doc)?.eq(split)).toBe(true);
      dora.undo.redo();
      await settled(ada, grace, dora);
      expect(pending(ada)).toEqual(['b0000002']);
    },
  );

  it('DOCE-COLLAB-4.1 undoes an accept of a suggestion whose marks name its thread', async () => {
    const join = openGuardedRoom();
    const ada = await join('ada');
    const grace = await join('grace');
    ada.run(suggestions.insertion);
    await settled(ada, grace);
    ada.run((state) => {
      let made: Transaction | null = null;
      linkSuggestionThread('b0000001', 'c0000001')(state, (tr) => (made = tr));
      return made;
    });
    await settled(ada, grace);
    grace.run((state) => decide(state, 'accept'));
    await settled(ada, grace);
    grace.undo.undo();
    await settled(ada, grace);
    expect(listSuggestions(expectPresent(sharedDocument(ada.provider.doc)))[0]?.thread).toBe(
      'c0000001',
    );
  });
});

function decide(
  state: EditorState,
  decision: SuggestionDecision,
  ids: readonly string[] = ['b0000001'],
): Transaction {
  const tr = state.tr;
  decideSuggestions(tr, decision, { ids: new Set(ids) });
  return tr;
}

const accepted = (doc: Node) => {
  const state = headlessEditor(doc).state;
  return state.apply(decide(state, 'accept')).doc;
};

describe('DOCE-COLLAB-7.7 what a writer may bring back', () => {
  const base = readFixture(file);
  const suggested = (make: (state: EditorState) => Transaction | null) => {
    const state = headlessEditor(base).state;
    return state.apply(expectPresent(make(state))).doc;
  };

  it('lets a writer bring back only what their own admitted change took away, as it was', () => {
    const doc = suggested(suggestions.insertion);
    const decided = accepted(doc);
    const decisions = createGuardDecisions();
    const bringBack = (actor: string, after: Node = doc) =>
      checkDocumentChange({
        before: decided,
        after,
        actor,
        permissions: RIGHTS.get(actor) ?? DECIDER,
        taken: decisions.takenBy(actor),
      });
    expect(bringBack('grace')).toBe(false);
    decisions.record('grace', { before: doc, after: decided, author: 'grace' });
    expect(bringBack('grace')).toBe(true);
    // Another writer did not take it, so may not forge it back in Ada's name.
    expect(bringBack('dora')).toBe(false);
    // Changed on its way back: other text under Ada's suggestion.
    const forged = suggested((state) => {
      const typed = state.tr.insertText(' at last', at(state.doc, '.'));
      return suggestTransaction(typed, state, { author: 'ada', newId: () => 'b0000001' });
    });
    expect(bringBack('grace', forged)).toBe(false);
    // Once brought back, it is no longer the writer's to bring back again.
    decisions.record('grace', { before: decided, after: doc, author: 'grace' });
    expect(bringBack('grace')).toBe(false);
  });

  it('keeps edit-free readers to what they may take away again', () => {
    const doc = suggested(suggestions.insertion);
    const decided = accepted(doc);
    const decisions = createGuardDecisions();
    decisions.record('dora', { before: doc, after: decided, author: 'dora' });
    // Bringing it back with an edit of the text beside it is not taking it away again.
    const state = headlessEditor(doc).state;
    const withEdit = state.apply(state.tr.insertText('Now ', at(doc, 'The'))).doc;
    const options = { actor: 'dora', permissions: DECIDER, taken: decisions.takenBy('dora') };
    expect(checkDocumentChange({ before: decided, after: doc, ...options })).toBe(true);
    expect(checkDocumentChange({ before: decided, after: withEdit, ...options })).toBe(false);
  });
});
