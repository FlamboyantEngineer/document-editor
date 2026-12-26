// @vitest-environment node
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { createMemoryHost } from '../host/memory-host.js';
import { createDocumentSession } from './document-session.js';

const ENTRY = fileURLToPath(new URL('./index.ts', import.meta.url));

describe('store-mode bundle', () => {
  it('DOCE-SESSION-3.1 refuses legacy room options before a store session opens', () => {
    expect(() =>
      createDocumentSession({
        host: createMemoryHost(),
        documentId: 'doc',
        // @ts-expect-error Room mode belongs to the room entry, also enforced for JavaScript callers.
        mode: 'room',
      }),
    ).toThrow(/createRoomSession/u);
  });

  it('DOCE-SESSION-3.1 DOCE-ENTRY-2.7 loads no realtime library for a store-mode session', async () => {
    const result = await build({
      entryPoints: [ENTRY],
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'browser',
      outdir: 'out',
      write: false,
      metafile: true,
      logLevel: 'silent',
      packages: 'external',
    });
    const imports = Object.values(result.metafile.outputs).flatMap((output) =>
      output.imports.map((each) => each.path),
    );
    const rooms = Object.keys(result.metafile.inputs).filter((path) =>
      path.includes('/session/room-'),
    );
    expect(rooms).toEqual([]);
    expect(imports.length).toBeGreaterThan(0);
    expect(imports.filter((path) => /^(@y\/|lib0|yjs)/.test(path))).toEqual([]);
  }, 30_000);
});
