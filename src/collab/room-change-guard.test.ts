// @vitest-environment node
import { encodeSyncUpdate } from '@flamboyantengineer/collaboration-tools/protocol';
import {
  createMemoryPersistence,
  createRoomServer,
  type RoomAdmission,
  type RoomHandle,
  type RoomServer,
  type RoomWriteRules,
} from '@flamboyantengineer/collaboration-tools/server';
import { applyUpdate, Doc } from '@y/y';
import type { Node } from 'prosemirror-model';
import { EditorState, type Plugin, TextSelection, type Transaction } from 'prosemirror-state';
import { afterEach, describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { calibrate, roundedReadings, runnerFactor } from '../../test/runner-speed.js';
import { createDocumentValues } from '../engine/document-values.js';
import { assignElementIds } from '../engine/element-ids.js';
import { idOf } from '../engine/footnote-model.js';
import { createFootnotes, insertFootnote } from '../engine/footnotes.js';
import { decideSuggestions, listSuggestions } from '../engine/suggestion-decisions.js';
import { suggestTransaction } from '../engine/suggestions.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { writeRoomDocument } from './convert.js';
import { CONTENT_TYPE, readContent } from './delta.js';
import { diffNodes } from './diff.js';
import { createRoomChangeGuard } from './room-change-guard.js';

const ADMISSIONS = new Map<string, string[]>([
  ['editor', ['edit', 'comment']],
  ['suggester', ['suggest']],
  ['decider', ['decide']],
  ['commenter', ['comment']],
  ['owner', ['suggest']],
]);

// The host's trusted resolver: each capability grants its own permission and nothing else.
const permissions = (_actor: { id: string }, capabilities: ReadonlySet<string>) => ({
  edit: capabilities.has('edit'),
  suggest: capabilities.has('suggest'),
  decide: capabilities.has('decide'),
  comment: capabilities.has('comment'),
});

const servers: RoomServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

const file = (count: number): DocumentFile => ({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: Array.from({ length: count }, (_, index) => ({
        type: 'paragraph',
        attrs: { id: `p${String(index)}` },
        content: [{ type: 'text', text: `Paragraph ${String(index)} of the sample text.` }],
      })),
    },
  ],
});

const counter = () => {
  let next = 0;
  return () => `0000${(next++).toString(16).padStart(4, '0')}`;
};

const settle = async () => {
  for (let round = 0; round < 5; round += 1)
    await new Promise((done) => {
      setImmediate(done);
    });
};

// A room server whose rules open the change guard, with a room seeded by the host.
async function serveRoom(paragraphs: number, seed: DocumentFile = file(paragraphs)) {
  const rules: RoomWriteRules = {
    openGuard: (shadow) => createRoomChangeGuard(shadow, { schema, permissions }),
  };
  const server = createRoomServer({
    host: {
      auth: {
        admit: ({ token }): Promise<RoomAdmission> =>
          Promise.resolve({
            ok: true,
            actor: { id: token ?? 'reader' },
            access: 'read-write',
            capabilities: ADMISSIONS.get(token ?? '') ?? [],
          }),
      },
      persistence: createMemoryPersistence(),
      permissions: { rulesFor: () => rules },
    },
  });
  servers.push(server);
  const handle = await server.openRoom('notes');
  const newId = counter();
  const seeded = handle.transact({ actor: { id: 'host' }, capabilities: ['edit'] }, (doc) =>
    writeRoomDocument(doc, seed, { schema, newId }),
  );
  if (!seeded) throw new Error('The host could not seed the room.');
  return { server, handle, newId };
}

// A writer that joins with `token`, edits a copy of the room as the editor's binding does, and
// sends each change as one frame; `closed` records whether the server closed it.
function joinAs(
  room: Awaited<ReturnType<typeof serveRoom>>,
  token: string,
  plugins: readonly Plugin[] = [],
) {
  const doc = new Doc();
  applyUpdate(doc, room.handle.snapshot());
  let closed = false;
  const connection = room.server.connect(
    { send: () => undefined, close: () => (closed = true) },
    { url: `/live/notes?token=${token}`, headers: {} },
  );
  let state = EditorState.create({
    doc: readContent(schema, doc.get(CONTENT_TYPE)) ?? undefined,
    plugins: [...plugins],
  });
  const send = (change: () => void) => {
    const updates: Uint8Array[] = [];
    const capture = (update: Uint8Array) => updates.push(update);
    doc.on('update', capture);
    doc.transact(change);
    doc.off('update', capture);
    for (const update of updates) connection.receive(encodeSyncUpdate(update));
  };
  return {
    get closed() {
      return closed;
    },
    /** Writes to the writer's copy of the room directly, as a raw client could. */
    write(change: (doc: Doc) => void) {
      send(() => change(doc));
    },
    edit(change: (state: EditorState) => Transaction, suggesting?: string) {
      const tr = change(state);
      const rewritten = suggesting
        ? suggestTransaction(tr, state, { author: suggesting, newId: room.newId })
        : tr;
      if (!rewritten) throw new Error('The change did nothing.');
      assignElementIds(rewritten, { newId: room.newId });
      // Applied with the writer's plugins, so what they append goes with the change.
      const { state: next } = state.applyTransaction(rewritten);
      const delta = diffNodes(state.doc, next.doc);
      state = next;
      send(() => doc.get(CONTENT_TYPE).applyDelta(delta));
    },
  };
}

function positionOf(doc: Node, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  if (found < 0) throw new Error(`No text "${value}".`);
  return found;
}

const typeAt =
  (value: string, text: string) =>
  (state: EditorState): Transaction => {
    const at = positionOf(state.doc, value);
    return state.tr.setSelection(TextSelection.create(state.doc, at)).insertText(text);
  };

// The room's text as the server holds it.
function roomText(handle: RoomHandle): string {
  const doc = new Doc();
  applyUpdate(doc, handle.snapshot());
  return readContent(schema, doc.get(CONTENT_TYPE))?.textContent ?? '';
}

function roomDoc(handle: RoomHandle): Doc {
  const doc = new Doc();
  applyUpdate(doc, handle.snapshot());
  return doc;
}

const embedMarks = (handle: RoomHandle) => {
  const marks: string[] = [];
  readContent(schema, roomDoc(handle).get(CONTENT_TYPE))?.descendants((node) => {
    if (node.type.name === 'embed_inline') marks.push(...node.marks.map((mark) => mark.type.name));
  });
  return marks;
};

// Suggests removing the embed, which marks it as a suggested deletion.
const removeEmbed = (state: EditorState): Transaction => {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (node.type.name === 'embed_inline') at = pos;
    return at < 0;
  });
  return state.tr.delete(at, at + 1);
};

// The marker of the footnote put in first, the later one in the room.
const markerAt = (doc: Node) => {
  let at = -1;
  doc.descendants((node, pos) => {
    if (node.type.name === 'footnote_reference' && idOf(node) !== 'n0000009') at = pos;
    return at < 0;
  });
  return at;
};

// A room holding one footnote, inserted by an editor or suggested by another writer.
const insertAt =
  (value: string, id: string) =>
  (state: EditorState): Transaction => {
    const at = positionOf(state.doc, value);
    const placed = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
    let made: Transaction | undefined;
    insertFootnote({ newId: () => id })(placed, (tr) => (made = tr));
    if (!made) throw new Error('The footnote was not inserted.');
    return made;
  };
// A room whose one footnote is inserted by an editor or suggested by another writer; then an
// editor puts a footnote before it. Neither change holds a number.
const footnoteRoom = async (suggestedBy?: string) => {
  const room = await serveRoom(1);
  const writer = joinAs(room, suggestedBy ?? 'editor', [createFootnotes()]);
  await settle();
  writer.edit(insertAt(' of the sample', 'n0000001'), suggestedBy);
  await settle();
  const editor = joinAs(room, 'editor');
  await settle();
  editor.edit(insertAt('Paragraph', 'n0000009'));
  await settle();
  if (writer.closed || editor.closed) throw new Error('A footnote was refused.');
  return room;
};

const markerMarks = (handle: RoomHandle) => {
  const doc = readContent(schema, roomDoc(handle).get(CONTENT_TYPE));
  const at = doc ? markerAt(doc) : -1;
  return doc?.nodeAt(at)?.marks.map((mark) => `${mark.type.name}:${String(mark.attrs.dataAuthor)}`);
};

describe('room change guard', () => {
  it('DOCE-COLLAB-6.7 keeps each writer to the permissions the host resolves, on a real room server', async () => {
    const room = await serveRoom(3);
    const editor = joinAs(room, 'editor');
    const suggester = joinAs(room, 'suggester');
    const commenter = joinAs(room, 'commenter');
    await settle();

    editor.edit(typeAt('Paragraph 0', 'Edited. '));
    suggester.edit(typeAt('Paragraph 1', 'Suggested. '), 'suggester');
    await settle();
    commenter.edit(typeAt('Paragraph 2', 'Not allowed. '));
    await settle();

    expect([editor.closed, suggester.closed, commenter.closed]).toEqual([false, false, true]);
    expect(roomText(room.handle)).toContain('Edited. Paragraph 0');
    expect(roomText(room.handle)).toContain('Suggested. Paragraph 1');
    expect(roomText(room.handle)).not.toContain('Not allowed.');
    room.handle.release();
  });

  it('DOCE-COLLAB-6.7 grants no permission through another: a suggester may not edit, a decider may not suggest', async () => {
    const room = await serveRoom(2);
    const suggester = joinAs(room, 'suggester');
    const decider = joinAs(room, 'decider');
    const editor = joinAs(room, 'editor');
    await settle();

    suggester.edit(typeAt('Paragraph 0', 'Plain. '));
    await settle();
    decider.edit(typeAt('Paragraph 1', 'Proposed. '), 'decider');
    await settle();
    editor.edit(typeAt('Paragraph 1', 'Kept. '));
    await settle();

    expect([suggester.closed, decider.closed, editor.closed]).toEqual([true, true, false]);
    expect(roomText(room.handle)).not.toContain('Plain.');
    expect(roomText(room.handle)).not.toContain('Proposed.');
    expect(roomText(room.handle)).toContain('Kept. Paragraph 1');
    room.handle.release();
  });

  it('DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.4 lets a decider accept a split that carries a third writer’s pending suggestion', async () => {
    const room = await serveRoom(2);
    const owner = joinAs(room, 'owner');
    const suggester = joinAs(room, 'suggester');
    await settle();
    owner.edit((state) => state.tr.insertText(' last', positionOf(state.doc, '1 of') + 1), 'owner');
    await settle();
    // The suggester joins after the owner's suggestion and splits the paragraph that holds it.
    const splitter = joinAs(room, 'suggester');
    await settle();
    splitter.edit((state) => state.tr.split(positionOf(state.doc, 'graph 1')), 'suggester');
    await settle();
    // A decider who joins now accepts the split; the owner's suggestion is read in its copy.
    const decider = joinAs(room, 'decider');
    await settle();
    decider.edit((state) => {
      const tr = state.tr;
      const split = listSuggestions(state.doc).find((each) => each.author === 'suggester');
      decideSuggestions(tr, 'accept', { ids: new Set([String(split?.id)]) });
      return tr;
    });
    await settle();

    expect([owner.closed, suggester.closed, splitter.closed, decider.closed]).toEqual([
      false,
      false,
      false,
      false,
    ]);
    const doc = readContent(schema, roomDoc(room.handle).get(CONTENT_TYPE));
    const left = doc
      ? listSuggestions(doc).map((each) => `${String(each.author)}:${each.inserted}`)
      : [];
    expect(left).toEqual(['owner: last']);
    expect(doc?.textBetween(0, doc.content.size, '|')).toBe(
      'Paragraph 0 of the sample text.|Para|graph 1 last of the sample text.',
    );
    room.handle.release();
  });

  it('DOCE-COLLAB-6.7 refuses a change to a type outside the room’s layout, whoever writes it', async () => {
    const room = await serveRoom(1);
    const editor = joinAs(room, 'editor');
    await settle();

    editor.write((doc) => doc.get('elsewhere').setAttr('hidden', 'data'));
    await settle();

    expect(editor.closed).toBe(true);
    expect(roomDoc(room.handle).get('elsewhere').getAttr('hidden')).toBeUndefined();
    room.handle.release();
  });

  // Two calibration readings take about two and a half seconds on a slow runner beside the room's
  // setup: the default five seconds is a harness limit there, not the budget.
  it(
    'DOCE-COLLAB-6.7 sorts each keystroke of a 1,000-paragraph room without copying the room',
    {
      timeout: 30_000,
    },
    async ({ annotate }) => {
      const room = await serveRoom(1000);
      const editor = joinAs(room, 'editor');
      await settle();
      const size = room.handle.snapshot().length;
      // The budget is the reference runner's, scaled by the calibration timed right beside the keystrokes
      // (DOCE-COLLAB-7.2).
      const readings = [calibrate()];

      const started = performance.now();
      for (let keystroke = 0; keystroke < 50; keystroke += 1) {
        editor.edit(typeAt(`Paragraph ${String(keystroke * 19)} `, 'x'));
      }
      const perKeystrokeMs = (performance.now() - started) / 50;
      readings.push(calibrate());
      const budgetMs = 10 * runnerFactor(readings);
      await annotate(
        JSON.stringify({
          perKeystrokeMs,
          calibrationMs: roundedReadings(readings),
          perKeystrokeBudgetMs: Number(budgetMs.toFixed(1)),
        }),
      );
      await settle();

      expect(editor.closed).toBe(false);
      expect(size).toBeGreaterThan(50_000);
      // Copying this room for each check took about 15 ms per keystroke (review 4, X-2); the guard on
      // the server's shadow takes about a millisecond, the writer's own diff included.
      expect(perKeystrokeMs).toBeLessThan(budgetMs);
      room.handle.release();
    },
  );

  describe('DOCE-COLLAB-4.1 DOCE-COLLAB-6.7 a suggester’s mark on an inline embed', () => {
    const holding = {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'p0' },
              content: [
                { type: 'text', text: 'Total ' },
                {
                  type: 'embed_inline',
                  attrs: {
                    id: 'e0000001',
                    kind: 'cell',
                    source: 'book!B2',
                    snapshot: 'r1',
                    text: '42',
                  },
                },
                { type: 'text', text: ' kept.' },
              ],
            },
          ],
        },
      ],
    } as DocumentFile;

    it('admits the mark as the suggester’s own', async () => {
      const room = await serveRoom(0, holding);
      const suggester = joinAs(room, 'suggester');
      await settle();
      suggester.edit(removeEmbed, 'suggester');
      await settle();
      expect(suggester.closed).toBe(false);
      expect(embedMarks(room.handle)).toEqual(['deletion']);
      // The guard's kept reading holds the mark, so a later keystroke is checked against it.
      suggester.edit(typeAt(' kept.', ' Also'), 'suggester');
      await settle();
      expect(suggester.closed).toBe(false);
      expect(roomText(room.handle)).toContain('Also kept.');
      room.handle.release();
    });

    it('refuses the mark under another writer’s name', async () => {
      const room = await serveRoom(0, holding);
      const suggester = joinAs(room, 'suggester');
      await settle();
      suggester.edit(removeEmbed, 'editor');
      await settle();
      expect(suggester.closed).toBe(true);
      expect(embedMarks(room.handle)).toEqual([]);
      room.handle.release();
    });
  });

  describe('DOCE-COLLAB-4.1 DOCE-COLLAB-6.7 a footnote marker’s mark', () => {
    it('refuses a suggester taking another writer’s insertion mark off a marker', async () => {
      const room = await footnoteRoom('owner');
      expect(markerMarks(room.handle)).toEqual(['insertion:owner']);
      const suggester = joinAs(room, 'suggester');
      await settle();
      suggester.edit((state) => {
        const at = markerAt(state.doc);
        const insertion = schema.marks.insertion;
        if (!insertion) throw new Error('No suggested insertions.');
        return state.tr.removeMark(at, at + 1, insertion);
      });
      await settle();
      expect(suggester.closed).toBe(true);
      expect(markerMarks(room.handle)).toEqual(['insertion:owner']);
      room.handle.release();
    });

    it('refuses a suggester a deletion mark under another writer’s name on a marker', async () => {
      const room = await footnoteRoom();
      expect(markerMarks(room.handle)).toEqual([]);
      const suggester = joinAs(room, 'suggester');
      await settle();
      suggester.edit((state) => {
        const at = markerAt(state.doc);
        const deletion = schema.marks.deletion;
        if (!deletion) throw new Error('No suggested deletions.');
        const mark = deletion.create({ dataId: 's0000010', dataAuthor: 'owner' });
        return state.tr.addMark(at, at + 1, mark);
      });
      await settle();
      expect(suggester.closed).toBe(true);
      expect(markerMarks(room.handle)).toEqual([]);
      room.handle.release();
    });

    it('DOCE-FOOTNOTES-2.2 holds no footnote number: one a writer sets is no change, so nothing reaches the room', async () => {
      const room = await footnoteRoom('owner');
      for (const token of ['suggester', 'editor']) {
        const writer = joinAs(room, token);
        await settle();
        writer.edit((state) => state.tr.setNodeAttribute(markerAt(state.doc), 'footnoteNumber', 2));
        await settle();
        expect(writer.closed).toBe(false);
      }
      expect(JSON.stringify(roomDoc(room.handle).get(CONTENT_TYPE).toJSON())).not.toMatch(
        /footnoteNumber/,
      );
      expect(markerMarks(room.handle)).toEqual(['insertion:owner']);
      room.handle.release();
    });

    it('DOCE-FOOTNOTES-2.2 refuses a suggester changing a footnote’s marker, which holds no number', async () => {
      const room = await footnoteRoom('owner');
      const suggester = joinAs(room, 'suggester');
      await settle();
      suggester.edit((state) =>
        state.tr.setNodeAttribute(markerAt(state.doc), 'footnoteId', 'n0000002'),
      );
      await settle();
      expect(suggester.closed).toBe(true);
      const held = readContent(schema, roomDoc(room.handle).get(CONTENT_TYPE));
      const marker = held ? held.nodeAt(markerAt(held)) : null;
      expect(marker && idOf(marker)).toBe('n0000001');
      expect(Object.keys(schema.nodes.footnote_reference?.spec.attrs ?? {})).not.toContain(
        'footnoteNumber',
      );
      room.handle.release();
    });
  });

  it('DOCE-COLLAB-4.1 DOCE-COLLAB-6.7 admits a suggested paragraph inserted whole with a marked inline embed, kept with its mark', async () => {
    const room = await serveRoom(1);
    const suggester = joinAs(room, 'suggester');
    await settle();
    suggester.edit((state) => {
      const type = schema.nodes.embed_inline;
      const block = schema.nodes.paragraph;
      if (!type || !block) throw new Error('No inline embeds.');
      const embed = type.create({
        id: 'e0000003',
        kind: 'cell',
        source: 'book!D4',
        snapshot: 'r1',
        text: '7',
      });
      const end = positionOf(state.doc, 'sample text.') + 'sample text.'.length + 1;
      return state.tr.insert(end, block.create(null, [schema.text('New '), embed]));
    }, 'suggester');
    await settle();
    expect(suggester.closed).toBe(false);
    const held = readContent(schema, roomDoc(room.handle).get(CONTENT_TYPE));
    const marks: string[] = [];
    held?.descendants((node) => {
      if (node.type.name === 'embed_inline')
        marks.push(...node.marks.map((mark) => mark.type.name));
    });
    expect(marks).toEqual(['insertion']);
    // The guard's reading holds the mark: the suggester's next keystroke in the paragraph passes.
    suggester.edit(typeAt('New ', 'Also '), 'suggester');
    await settle();
    expect(suggester.closed).toBe(false);
    room.handle.release();
  });

  it('DOCE-COLLAB-6.7 DOCE-FORMAT-1.7 takes a change of the language or variable texts from an editor only', async () => {
    const room = await serveRoom(2);
    const editor = joinAs(room, 'editor');
    await settle();
    const stored = () => readContent(schema, roomDoc(room.handle).get(CONTENT_TYPE))?.attrs;

    editor.edit((state) =>
      state.tr
        .setDocAttribute('values', { 'document.name': 'Interface notes' })
        .setDocAttribute('language', 'en-GB'),
    );
    await settle();
    expect(editor.closed).toBe(false);
    expect(stored()).toMatchObject({
      language: 'en-GB',
      values: { 'document.name': 'Interface notes' },
    });

    // A suggestion cannot record a change of the top node, so a suggester may not make one. They
    // join after the editor's change, so theirs come after it.
    const suggester = joinAs(room, 'suggester');
    const commenter = joinAs(room, 'commenter');
    await settle();
    suggester.edit((state) => state.tr.setDocAttribute('values', { 'document.name': 'Mine' }));
    commenter.edit((state) => state.tr.setDocAttribute('language', 'fr'));
    await settle();
    expect([suggester.closed, commenter.closed]).toEqual([true, true]);
    expect(stored()).toMatchObject({
      language: 'en-GB',
      values: { 'document.name': 'Interface notes' },
    });
    room.handle.release();
  });

  it('DOCE-COLLAB-6.7 DOCE-PAGINATION-8.8 sends no change of the variable texts from a suggester', async () => {
    const room = await serveRoom(1);
    // The editor's plugin stores no text while its writer suggests (`source` gives null).
    const suggester = joinAs(room, 'suggester', [createDocumentValues(() => null)]);
    await settle();
    // A variable is no suggestion's to insert: the insertion mark cannot hold it.
    const state = EditorState.create({
      doc: readContent(schema, roomDoc(room.handle).get(CONTENT_TYPE)) ?? undefined,
    });
    const variable = schema.nodes.template_variable?.create({ variableKey: 'document.name' });
    if (!variable) throw new Error('The schema has no variables.');
    const inserted = state.tr.insert(positionOf(state.doc, 'Paragraph 0'), variable);
    expect(suggestTransaction(inserted, state, { author: 'suggester' })).toBeNull();
    // Text the suggester types goes as a suggestion, with no change of the top node.
    suggester.edit(typeAt('Paragraph 0', 'Typed. '), 'suggester');
    await settle();
    expect(suggester.closed).toBe(false);
    const doc = readContent(schema, roomDoc(room.handle).get(CONTENT_TYPE));
    expect(doc?.textContent).toContain('Typed. Paragraph 0');
    expect(doc?.attrs.values).toBeNull();
    room.handle.release();
  });
});
