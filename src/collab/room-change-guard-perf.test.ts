// @vitest-environment node
import { encodeSyncUpdate } from '@flamboyantengineer/collaboration-tools/protocol';
import {
  createMemoryPersistence,
  createRoomServer,
} from '@flamboyantengineer/collaboration-tools/server';
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from '@y/y';
import type { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { expect, it, vi } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { calibrate, roundedReadings, runnerFactor } from '../../test/runner-speed.js';
import type { DocumentFile } from '../model/index.js';
import { writeRoomDocument } from './convert.js';
import { readContent } from './delta.js';
import { diffNodes } from './diff.js';
import { createRoomChangeGuard } from './room-change-guard.js';

function seedDocument(file: DocumentFile, proposals: number): Uint8Array {
  const doc = new Doc();
  writeRoomDocument(doc, file, { schema });
  if (proposals) {
    const held = readContent(schema, doc.get('content'));
    if (!held) throw new Error('Missing seed.');
    const mark = schema.marks.insertion;
    if (!mark) throw new Error('Missing insertion.');
    const tr = EditorState.create({ doc: held }).tr;
    let next = 0;
    held.descendants((node, pos) => {
      if (node.isTextblock && next < proposals) {
        tr.addMark(
          pos + 1,
          pos + 5,
          mark.create({ dataId: `s${String(next++)}`, dataAuthor: 'reviewer' }),
        );
        return false;
      }
      return true;
    });
    doc.get('content').applyDelta(diffNodes(held, tr.doc));
  }
  const update = encodeStateAsUpdate(doc);
  doc.destroy();
  return update;
}

function prepareUpdates(doc: Doc): Uint8Array[] {
  const initial = readContent(schema, doc.get('content'));
  if (!initial) throw new Error('Missing seeded content.');
  let held: Node = initial;
  let at = 0;
  held.descendants((node, pos) => {
    if (
      !at &&
      node.isText &&
      !node.marks.some((mark) =>
        ['insertion', 'deletion', 'format_change'].includes(mark.type.name),
      )
    )
      at = pos + 1;
  });
  return Array.from({ length: 25 }, () => {
    const before = encodeStateVector(doc);
    const next = EditorState.create({ doc: held }).tr.insertText('x', at).doc;
    doc.get('content').applyDelta(diffNodes(held, next));
    held = next;
    return encodeSyncUpdate(encodeStateAsUpdate(doc, before));
  });
}

it.for([
  { paragraphs: 200, proposals: 0, medianBudget: 5 },
  { paragraphs: 1000, proposals: 0, medianBudget: 12 },
  { paragraphs: 3000, proposals: 0, medianBudget: 35 },
  { paragraphs: 1000, proposals: 500, medianBudget: 20 },
])(
  'DOCE-COLLAB-7.2 checks semantic shadow and live follow at $paragraphs paragraphs and $proposals proposals',
  { timeout: 30_000 },
  async ({ paragraphs, proposals, medianBudget }, { annotate }) => {
    // The budget is the reference runner's, scaled by the calibration timed before the room is set
    // up, whose garbage the setup collects, and right after the frames (DOCE-COLLAB-7.2).
    const readings = [calibrate()];
    const file: DocumentFile = {
      formatVersion: 1,
      template: null,
      sections: [
        {
          name: null,
          content: Array.from({ length: paragraphs }, (_, index) => ({
            type: 'paragraph',
            attrs: { id: `p${index.toString().padStart(8, '0')}` },
            content: [
              {
                type: 'text',
                text: 'A representative paragraph contains ordinary document text, several words and a stable element identity.',
              },
            ],
          })),
        },
      ],
    };
    let checked = 0;
    let sent = 0;
    let closed = false;
    const server = createRoomServer({
      host: {
        persistence: createMemoryPersistence(),
        seeds: { seed: () => Promise.resolve(seedDocument(file, proposals)) },
        auth: {
          admit: () =>
            Promise.resolve({
              ok: true,
              actor: { id: 'editor' },
              access: 'read-write',
              capabilities: ['edit'],
            }),
        },
        permissions: {
          rulesFor: () => ({
            openGuard: (shadow) => {
              const guard = createRoomChangeGuard(shadow, {
                schema,
                permissions: () => ({ edit: true, suggest: false, comment: false, decide: false }),
              });
              return {
                check(change) {
                  checked++;
                  return guard.check(change);
                },
                destroy: () => guard.destroy(),
              };
            },
          }),
        },
      },
    });
    const handle = await server.openRoom('notes');
    const writer = new Doc();
    applyUpdate(writer, handle.snapshot());
    const updates = prepareUpdates(writer);
    const connection = server.connect(
      {
        send: () => {
          sent++;
        },
        close: () => {
          closed = true;
        },
      },
      { url: '/live/notes', headers: {} },
    );
    await vi.waitFor(() => expect(sent).toBeGreaterThan(0));
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    try {
      const samples: number[] = [];
      for (const [index, frame] of updates.entries()) {
        const before = checked;
        const started = performance.now();
        connection.receive(frame);
        const elapsed = performance.now() - started;
        expect(checked).toBe(before + 1);
        if (index >= 5) samples.push(elapsed);
      }
      readings.push(calibrate());
      const factor = runnerFactor(readings);
      samples.sort((a, b) => a - b);
      const median = samples[10];
      const p95 = samples[19];
      // The readings go to the job log as a notice of this case.
      await annotate(
        JSON.stringify({
          paragraphs,
          proposals,
          medianMs: median,
          p95Ms: p95,
          calibrationMs: roundedReadings(readings),
          factor: Number(factor.toFixed(2)),
          medianBudgetMs: Number((medianBudget * factor).toFixed(1)),
        }),
      );
      expect(closed).toBe(false);
      expect(median).toBeDefined();
      expect(median).toBeLessThan(medianBudget * factor);
      const settled = new Doc();
      applyUpdate(settled, handle.snapshot());
      expect(
        readContent(schema, settled.get('content'))?.eq(
          expectPresent(readContent(schema, writer.get('content'))),
        ),
      ).toBe(true);
      settled.destroy();
    } finally {
      connection.closed();
      handle.release();
      writer.destroy();
      await server.close();
    }
  },
  // The calibration readings alone take about two and a half seconds on a slow runner, before the
  // room opens: the default five seconds is a harness limit there, not a budget.
);
