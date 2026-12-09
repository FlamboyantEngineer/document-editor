// @vitest-environment node
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from '@y/y';
import type { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { calibrate, roundedReadings, runnerFactor } from '../../test/runner-speed.js';
import type { DocumentFile } from '../model/index.js';
import { writeRoomDocument } from './convert.js';
import { readContent } from './delta.js';
import { diffNodes } from './diff.js';
import { createRoomChangeGuard } from './room-change-guard.js';

const TEXT =
  'A representative paragraph contains ordinary document text, several words and a stable element identity.';

function longFile(paragraphs: number): DocumentFile {
  return {
    formatVersion: 1,
    template: null,
    sections: [
      {
        name: null,
        content: Array.from({ length: paragraphs }, (_, index) => ({
          type: 'paragraph',
          attrs: { id: `p${index.toString().padStart(8, '0')}` },
          content: [{ type: 'text', text: TEXT }],
        })),
      },
    ],
  };
}

function median(samples: readonly number[]): number {
  return expectPresent([...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)]);
}

it(
  'DOCE-COLLAB-7.2 holds the guard to under 2 ms for one typed letter at 299k positions',
  { timeout: 60_000 },
  async ({ annotate }) => {
    const readings = [calibrate()];
    const seed = new Doc();
    writeRoomDocument(seed, longFile(2830), { schema });
    const seeded = encodeStateAsUpdate(seed);
    seed.destroy();
    const room = new Doc();
    const bare = new Doc();
    const writer = new Doc();
    for (const doc of [room, bare, writer]) applyUpdate(doc, seeded);
    let held: Node = expectPresent(readContent(schema, writer.get('content')));
    // Yjs computes a change's deep delta once per event, in O(items): the first observer reads it,
    // so its time is Yjs's own and the guard's observer, registered after it, finds it cached.
    let deltaMs = 0;
    room.get('content').observeDeep((event) => {
      const started = performance.now();
      expect(event.deltaDeep).toBeDefined();
      deltaMs += performance.now() - started;
    });
    const guard = createRoomChangeGuard(room, {
      schema,
      permissions: () => ({ edit: true, suggest: false, comment: false, decide: false }),
    });
    const at = Math.floor(held.content.size / 2) + 3;
    const guarded: number[] = [];
    const yjs: number[] = [];
    try {
      for (let index = 0; index < 30; index++) {
        const before = encodeStateVector(writer);
        const next = EditorState.create({ doc: held }).tr.insertText('x', at).doc;
        writer.get('content').applyDelta(diffNodes(held, next));
        held = next;
        const update = encodeStateAsUpdate(writer, before);
        let started = performance.now();
        applyUpdate(bare, update);
        const bareMs = performance.now() - started;
        let answer: boolean | 'conflict' = false;
        deltaMs = 0;
        const checked = (transaction: Parameters<typeof guard.check>[0]['transaction']) => {
          const checkStarted = performance.now();
          answer = guard.check({ actor: { id: 'editor' }, capabilities: new Set(), transaction });
          return performance.now() - checkStarted;
        };
        let checkMs = 0;
        const onAfter = (transaction: Parameters<typeof checked>[0]) => {
          checkMs = checked(transaction);
        };
        room.on('afterTransaction', onAfter);
        started = performance.now();
        applyUpdate(room, update);
        const roomMs = performance.now() - started - checkMs;
        room.off('afterTransaction', onAfter);
        expect(answer).toBe(true);
        if (index < 5) continue;
        yjs.push(bareMs + deltaMs);
        guarded.push(Math.max(0, roomMs - bareMs - deltaMs) + checkMs);
      }
      readings.push(calibrate());
      const factor = runnerFactor(readings);
      const guardMs = median(guarded);
      await annotate(
        JSON.stringify({
          positions: held.content.size,
          guardMedianMs: Number(guardMs.toFixed(2)),
          yjsMedianMs: Number(median(yjs).toFixed(2)),
          calibrationMs: roundedReadings(readings),
          factor: Number(factor.toFixed(2)),
          budgetMs: Number((2 * factor).toFixed(1)),
        }),
      );
      expect(held.content.size).toBeGreaterThan(299_000);
      expect(guardMs).toBeLessThan(2 * factor);
      expect(readContent(schema, room.get('content'))?.eq(held)).toBe(true);
    } finally {
      guard.destroy();
      for (const doc of [room, bare, writer]) doc.destroy();
    }
  },
);
