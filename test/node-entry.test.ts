// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import manifest from '../package.json' with { type: 'json' };
import lock from '../package-lock.json' with { type: 'json' };
import {
  namesWithTwoHomes,
  packageEntries,
  pluginKeyExports,
  readEntryNames,
  readEntrySurface,
  readSpecWords,
  unnamedExports,
  wholeModuleExports,
} from '../scripts/lib/entry-names.mjs';

it('DOCE-ENTRY-2.7 keeps the UI peer, development dependency and installed resolution at one commit', () => {
  const name = '@flamboyantengineer/ui-components';
  const peer = manifest.peerDependencies[name];
  expect(peer).toMatch(/^git\+https:\/\/.+#[0-9a-f]{40}$/u);
  expect(peer).toBe(manifest.devDependencies[name]);
  expect(lock.packages[''].peerDependencies[name]).toBe(peer);
  expect(lock.packages[''].devDependencies[name]).toBe(peer);
  const resolved = lock.packages[`node_modules/${name}`].resolved;
  expect(resolved.split('#')[1]).toBe(peer.split('#')[1]);
});

describe('server-safe entry points', () => {
  it('DOCE-ENTRY-1.2 loads ./model, ./document and ./host without DOM globals', async () => {
    expect('document' in globalThis).toBe(false);
    expect('window' in globalThis).toBe(false);
    const [model, documents, host] = await Promise.all([
      import('../src/model/index.js'),
      import('../src/document/index.js'),
      import('../src/host/index.js'),
    ]);
    expect(model.createDocumentSchema).toBeTypeOf('function');
    expect(documents.compareVersions).toBeTypeOf('function');
    expect(host.createMemoryHost).toBeTypeOf('function');
    expect('document' in globalThis).toBe(false);
  });

  it('DOCE-ENTRY-1.1 DOCE-FORMAT-6.4 reads, compares and describes a stored document on a server', async () => {
    const { createDocumentSchema, readDocumentFile } = await import('../src/model/index.js');
    const { compareVersions, describeBlocks, diffText, writeStaticHtml } =
      await import('../src/document/index.js');
    const schema = createDocumentSchema();
    const read = (text: string) =>
      readDocumentFile(
        {
          formatVersion: 1,
          sections: [
            {
              name: null,
              content: [
                { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text }] },
              ],
            },
          ],
        },
        schema,
      ).doc;
    const [older, newer] = [read('Alpha'), read('Alpha beta')];
    expect(compareVersions(older, newer).map(({ kind, id }) => [kind, id])).toEqual([
      ['modification', 'a0000001'],
    ]);
    expect(describeBlocks(newer).map(({ elementId, text }) => [elementId, text])).toEqual([
      ['a0000001', 'Alpha beta'],
    ]);
    expect(diffText('Alpha', 'Alpha beta').map(({ kind }) => kind)).toContain('inserted');
    expect(writeStaticHtml(newer)).toContain('<p data-id="a0000001">Alpha beta</p>');
  });

  it('DOCE-ENTRY-1.1 exports the stored-file readers and the merge a server runs', async () => {
    const documents = await import('../src/document/index.js');
    for (const name of [
      'mergeDocuments',
      'listStoredEmbeds',
      'listStoredContributors',
      'updateStoredThreads',
      'getAuthoredContent',
    ] as const) {
      expect(documents[name]).toBeTypeOf('function');
    }
    expect('document' in globalThis).toBe(false);
  });

  it('DOCE-ENTRY-1.3 seeds a shared room and reads it back without DOM globals', async () => {
    const { createDocumentSchema } = await import('../src/model/index.js');
    const { encodeRoomDocument, decodeRoomDocument } = await import('../src/collab/index.js');
    expect('document' in globalThis).toBe(false);
    const schema = createDocumentSchema();
    const file = {
      formatVersion: 1 as const,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'a0000001' },
              content: [{ type: 'text', text: 'Alpha' }],
            },
          ],
        },
      ],
    };
    const update = encodeRoomDocument(file, { schema });
    expect(decodeRoomDocument(update, { schema })?.sections).toEqual(file.sections);
    expect('window' in globalThis).toBe(false);
  });
});

// The packages an entry loads at run time: its modules bundled, every package left external, and
// type-only imports dropped as the compiled entry drops them.
async function entryGraph(entry: string) {
  const { build } = await import('esbuild');
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    metafile: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    logLevel: 'silent',
  });
  const imports = Object.values(result.metafile.outputs).flatMap((output) => output.imports);
  return {
    packages: [...new Set(imports.filter((item) => item.external).map((item) => item.path))],
    sources: Object.keys(result.metafile.inputs),
  };
}

describe('entry dependencies', () => {
  it('DOCE-ENTRY-2.7 DOCE-ENTRY-3.1 DOCE-SESSION-3.1 loads editor components and room peers only where needed', async () => {
    const optional = /^(?:@y\/y|lib0)(?:\/|$)/u;
    for (const entry of ['src/index.ts', 'src/engine/index.ts', 'src/pagination/index.ts']) {
      const { packages, sources } = await entryGraph(entry);
      expect(
        packages.filter((name) => optional.test(name)),
        entry,
      ).toEqual([]);
      const hasComponents = sources.some((path) =>
        path.replaceAll('\\', '/').startsWith('src/components/'),
      );
      expect(hasComponents, entry).toBe(entry === 'src/index.ts');
      if (entry === 'src/pagination/index.ts') {
        expect(
          packages.filter((name) => name.startsWith('@flamboyantengineer/ui-components')),
        ).toEqual([]);
      }
    }
    const room = await entryGraph('src/components/document-session/room/index.ts');
    expect(room.packages).toContain('@y/y');
  }, 30_000);

  // Packages that draw the editor; a server entry that loads one installs and runs the browser stack.
  const VIEW_PACKAGES =
    /^(react|react-dom|react-aria|react-aria-components|react-stately|react-reconciler|@handlewithcare\/react-prosemirror|@flamboyantengineer\/ui-components\/rich-text-editor)$/;

  it('DOCE-ENTRY-1.4 loads no editor view package from ./model, ./document or ./collab', async () => {
    for (const entry of ['src/model/index.ts', 'src/document/index.ts', 'src/collab/index.ts']) {
      const { packages } = await entryGraph(entry);
      expect(
        packages.filter((name) => VIEW_PACKAGES.test(name)),
        entry,
      ).toEqual([]);
    }
  }, 30_000);
});

describe('one home per name', () => {
  it('DOCE-ENTRY-3.1 finds a name that two entries export', () => {
    expect(
      namesWithTwoHomes({
        '.': ['DocumentEditor', 'readDocumentFile'],
        './model': ['readDocumentFile', 'DocumentFile'],
        './host': ['DocumentFile'],
      }),
    ).toEqual([
      { name: 'DocumentFile', entries: ['./model', './host'] },
      { name: 'readDocumentFile', entries: ['.', './model'] },
    ]);
  });

  it('DOCE-ENTRY-3.1 exports each name from one entry of the package', () => {
    const root = fileURLToPath(new URL('../', import.meta.url));
    expect(packageEntries(root).map(({ entry }) => entry)).toEqual(
      expect.arrayContaining([
        '.',
        './engine',
        './pagination',
        './model',
        './host',
        './document',
        './import',
        './collab',
        './room',
      ]),
    );
    const names = readEntryNames(root);
    expect(names['.']).toEqual(expect.arrayContaining(['DocumentEditor', 'createDocumentSession']));
    expect(names['./engine']).toEqual(
      expect.arrayContaining(['createDocumentEditing', 'undoCommand', 'createViewOnlyWidget']),
    );
    expect(names['./pagination']).toEqual(
      expect.arrayContaining(['createPagedProjection', 'getPageMetrics', 'layoutDocument']),
    );
    expect(names['.']).not.toContain('readDocumentFile');
    expect(names['./model']).toContain('readDocumentFile');
    expect(namesWithTwoHomes(names)).toEqual([]);
  }, 120_000);
});

describe('public names', () => {
  const surface = {
    createThing: { type: false, shows: ['ThingOptions'] },
    ThingOptions: { type: true, shows: ['ThingSize'] },
    ThingSize: { type: true, shows: [] },
    thingKey: { type: false, shows: [] },
    LooseType: { type: true, shows: [] },
    helper: { type: false, shows: [] },
  };

  it('DOCE-ENTRY-3.2 keeps the names a spec names and the types they show', () => {
    expect(unnamedExports(surface, new Set(['createThing', 'shall']))).toEqual([
      'LooseType',
      'helper',
      'thingKey',
    ]);
  });

  it('DOCE-ENTRY-3.2 does not make a value public because a public name shows it', () => {
    const shown = { ...surface, ThingSize: { type: true, shows: ['helper'] } };
    expect(unnamedExports(shown, new Set(['createThing']))).toContain('helper');
  });

  it('DOCE-ENTRY-3.2 exports from the package only names its specs make public', () => {
    const root = fileURLToPath(new URL('../', import.meta.url));
    const read = readEntrySurface(root);
    expect(read['.']?.['DocumentEditorProps']?.type).toBe(true);
    const words = readSpecWords(root);
    expect(words.has('DocumentEditor')).toBe(true);
    expect(
      Object.entries(read).flatMap(([entry, names]) =>
        unnamedExports(names, words).map((name) => `${entry} ${name}`),
      ),
    ).toEqual([]);
  }, 120_000);
});

describe('plugin keys', () => {
  it('DOCE-ENTRY-3.3 finds the plugin keys an entry exports', () => {
    expect(
      pluginKeyExports({
        thingKey: { type: false, shows: [], pluginKey: true },
        getThingState: { type: false, shows: [], pluginKey: false },
      }),
    ).toEqual(['thingKey']);
  });

  it('DOCE-ENTRY-3.3 exports no plugin key from the package', () => {
    const read = readEntrySurface(fileURLToPath(new URL('../', import.meta.url)));
    expect(Object.values(read).flatMap((names) => pluginKeyExports(names))).toEqual([]);
  }, 120_000);
});

describe('whole-module exports', () => {
  it('DOCE-ENTRY-3.2 refuses export * of a module that is not a barrel', () => {
    const root = mkdtempSync(join(tmpdir(), 'entries-'));
    try {
      mkdirSync(join(root, 'src', 'parts'), { recursive: true });
      const write = (path: string, text: string) => writeFileSync(join(root, 'src', path), text);
      write('parts/thing.ts', 'export const thing = 1;\nexport const helper = 2;\n');
      write('parts/index.ts', "export { thing } from './thing.js';\n");
      write('names.ts', "export * from './parts/index.js';\n");
      write('index.ts', "export * from './names.js';\nexport * from './parts/thing.js';\n");
      expect(wholeModuleExports(root)).toEqual(['src/index.ts: src/parts/thing.ts']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('DOCE-ENTRY-3.2 allows a TSX barrel reached through an emitted .js path and reports a TSX implementation', () => {
    const root = mkdtempSync(join(tmpdir(), 'entries-'));
    try {
      mkdirSync(join(root, 'src'));
      const write = (path: string, text: string) => writeFileSync(join(root, 'src', path), text);
      write('component.tsx', 'export const Panel = () => <p>Panel</p>;\n');
      write('barrel.tsx', "export { Panel } from './component.js';\n");
      write('index.ts', "export * from './barrel.js';\nexport * from './component.js';\n");
      expect(wholeModuleExports(root)).toEqual(['src/index.ts: src/component.tsx']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('DOCE-ENTRY-3.2 reports external and unresolved star exports by their import path', () => {
    const root = mkdtempSync(join(tmpdir(), 'entries-'));
    try {
      mkdirSync(join(root, 'src'));
      writeFileSync(
        join(root, 'src', 'index.ts'),
        "export * from 'react';\nexport * from './missing.js';\n",
      );
      expect(wholeModuleExports(root)).toEqual([
        'src/index.ts: ./missing.js',
        'src/index.ts: react',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('DOCE-ENTRY-3.2 takes all of only barrels in the package sources', () => {
    expect(wholeModuleExports(fileURLToPath(new URL('../', import.meta.url)))).toEqual([]);
  });
});
