// @vitest-environment node
// Two or three writers type, delete, retype and format words in a shared room, their updates
// reaching the room and the room's reaching them late and interleaved, and some editors holding the
// room's changes while their writer goes on editing, as during a gesture. Every word a writer typed
// must end in the room exactly once, no word a writer deleted may come back, and the document's
// own text must still read in its order. Each seed runs on both room layouts (DOCE-COLLAB-6.10),
// with the writers' client ids rising and falling.

import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import {
  createRelayRoom,
  type HeadlessEditor,
  headlessEditor,
  readFixture,
  seededRandom,
  sharedDocument,
} from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import blockquotes from '../../test/fixtures/documents/blockquotes.json' with { type: 'json' };
import nestedLists from '../../test/fixtures/documents/nested-lists.json' with { type: 'json' };
import type { DocumentFile } from '../model/index.js';
import type { RoomLayout } from './room-layout.js';

const DOCUMENTS = [blockquotes, nestedLists] as unknown as DocumentFile[];
const SEEDS = 12;
const ROUNDS = 60;
const TIMEOUT = 60_000;

// A word no fixture holds: a letter of the writer, a number and two characters around them.
const TOKEN = /[一-巿][a-z]\d+[帀-淿]/g;
const tokenOf = (writer: number, n: number) =>
  `${String.fromCharCode(0x4e00 + n)}${'agl'[writer] ?? 'x'}${String(n)}${String.fromCharCode(0x5e00 + n)}`;

type Textblock = { node: Node; from: number; to: number };

function textblocks(doc: Node): Textblock[] {
  const found: Textblock[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) found.push({ node, from: pos + 1, to: pos + node.nodeSize - 1 });
    return !node.isTextblock;
  });
  return found;
}

// How many times each word appears in a document's text blocks.
function census(doc: Node): Map<string, number> {
  const found = new Map<string, number>();
  for (const { node } of textblocks(doc)) {
    for (const [token] of node.textContent.matchAll(TOKEN))
      found.set(token, (found.get(token) ?? 0) + 1);
  }
  return found;
}

// The places in a text block between words, where a word can go.
function boundaries({ node, from }: Textblock): number[] {
  const places: number[] = [];
  let offset = 0;
  let text = '';
  node.forEach((child) => {
    text += child.isText ? (child.text ?? '') : '\u0000'.repeat(child.nodeSize);
  });
  for (; offset <= text.length; offset += 1) {
    const [before, after] = [text[offset - 1] ?? ' ', text[offset] ?? ' '];
    if (before === '\u0000' || after === '\u0000') continue;
    if (/\s/.test(before) || /\s/.test(after)) places.push(from + offset);
  }
  return places;
}

// The words written so far in a text block, with where they are.
function tokensIn({ node, from }: Textblock) {
  const found: { token: string; from: number; to: number }[] = [];
  let offset = 0;
  node.forEach((child) => {
    for (const match of child.isText ? (child.text ?? '').matchAll(TOKEN) : []) {
      const at = from + offset + match.index;
      found.push({ token: match[0], from: at, to: at + match[0].length });
    }
    offset += child.nodeSize;
  });
  return found;
}

interface World {
  readonly random: () => number;
  readonly typed: Set<string>;
  readonly deleted: Set<string>;
  count: number;
}

const pick = <T>(random: () => number, list: readonly T[]): T | undefined =>
  list[Math.floor(random() * list.length)];

// One writer's edit: a word typed key by key, a word deleted or retyped, or formatting.
function edit(world: World, editor: HeadlessEditor, writer: number): void {
  const { random } = world;
  const block = pick(random, textblocks(editor.state.doc));
  if (!block) return;
  const roll = random();
  const word = pick(random, tokensIn(block));
  if (roll < 0.5) {
    const at = pick(random, boundaries(block));
    if (at === undefined) return;
    world.count += 1;
    const token = tokenOf(writer, world.count);
    world.typed.add(token);
    [...`${token} `].forEach((key, index) => {
      editor.dispatch(editor.state.tr.insertText(key, at + index));
    });
  } else if (roll < 0.7 && word) {
    world.deleted.add(word.token);
    editor.dispatch(editor.state.tr.delete(word.from, word.to));
  } else if (roll < 0.85 && word) {
    world.deleted.add(word.token);
    world.count += 1;
    const token = tokenOf(writer, world.count);
    world.typed.add(token);
    editor.dispatch(editor.state.tr.insertText(token, word.from, word.to));
  } else if (block.to > block.from) {
    const from = block.from + Math.floor(random() * (block.to - block.from));
    const to = Math.min(block.to, from + 1 + Math.floor(random() * 12));
    const mark = documentSchema.marks[pick(random, ['strong', 'em']) ?? 'em'];
    if (mark) editor.dispatch(editor.state.tr.addMark(from, to, mark.create()));
  }
}

// The text of a document's blocks without the words the writers wrote, which keeps its order.
const ownText = (doc: Node): string =>
  textblocks(doc)
    .map(({ node }) => node.textContent.replace(TOKEN, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

type Run = { held: boolean; layout: RoomLayout; ids: 'rising' | 'falling' };

function run(seed: number, { held, layout, ids }: Run): void {
  const random = seededRandom(seed);
  const start = readFixture(DOCUMENTS[seed % DOCUMENTS.length] as DocumentFile);
  const seedEditor = headlessEditor(start, { layout });
  const room = createRelayRoom(seedEditor.doc);
  const count = 2 + (seed % 2);
  const writers = Array.from({ length: count }, (_, index) => {
    const id = seed * 10 + (ids === 'rising' ? index + 1 : count - index);
    return headlessEditor(start, { doc: room.join(id), manual: true, layout });
  });
  const world: World = { random, typed: new Set(), deleted: new Set(), count: 0 };
  for (let round = 0; round < ROUNDS; round += 1) {
    writers.forEach((editor, index) => {
      edit(world, editor, index);
      // A writer whose gesture holds the room's changes goes on editing before they arrive.
      if (!held || random() < 0.4) editor.runScheduled();
    });
    room.deliver(() => (random() < 0.5 ? 0 : Infinity));
  }
  for (let pass = 0; pass < 6; pass += 1) {
    for (const editor of writers) editor.runScheduled();
    room.deliver(() => Infinity);
  }
  const doc = sharedDocument(room.room, layout);
  if (!doc) throw new Error('The room is empty.');
  for (const editor of writers) expect(editor.state.doc.toJSON()).toEqual(doc.toJSON());
  expect(ownText(doc), `seed ${String(seed)}`).toBe(ownText(start));
  const found = census(doc);
  for (const token of world.typed) {
    const expected = world.deleted.has(token) ? 0 : 1;
    expect(found.get(token) ?? 0, `seed ${String(seed)}: ${token}`).toBe(expected);
  }
}

const VARIANTS = (['tree', 'flow'] as const).flatMap((layout) =>
  (['rising', 'falling'] as const).map((ids) => ({ layout, ids })),
);

describe('words written at once in a shared room', () => {
  it.each(VARIANTS)(
    'DOCE-COLLAB-4.12 keeps every word typed once, and every word deleted gone ($layout layout, ids $ids)',
    (variant) => {
      for (let seed = 1; seed <= SEEDS; seed += 1) run(seed, { held: false, ...variant });
    },
    TIMEOUT,
  );

  it.each(VARIANTS)(
    'DOCE-COLLAB-4.13 keeps them so while editors hold the room’s changes and go on editing ($layout layout, ids $ids)',
    (variant) => {
      for (let seed = 1; seed <= SEEDS; seed += 1) run(seed, { held: true, ...variant });
    },
    TIMEOUT,
  );
});
