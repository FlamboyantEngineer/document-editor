#!/usr/bin/env node
// The packed-consumer check (README, Tested set): packs the built package, installs it into an
// empty consumer beside the tested set and the git pins, with strict peers and no overrides, then
// installs again from the consumer's lock with `npm ci`. Each package the editor shares with the
// host must be installed once, and the client and server entries must load in Node. Needs the
// built package (`npm run build`) and read access to the pinned repositories.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packTarball, runNpm } from '@flamboyantengineer/ui-components/tooling/lib/npm.mjs';
import { checkSessionConsumer } from './lib/session-consumers.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = async (path) => JSON.parse(await readFile(path, 'utf8'));
const manifest = await read(join(root, 'package.json'));
const tested = await read(join(root, 'scripts/tested-set.json'));

const pins = Object.fromEntries(
  tested.pinned.map((name) => {
    const pin = manifest.devDependencies[name];
    assert.match(pin ?? '', /^git\+https:\/\/.+#[0-9a-f]{40}$/, `${name} is not pinned by commit.`);
    return [name, pin];
  }),
);
// Each peer the tested set names must be one the package accepts exactly as tested.
for (const [name, version] of Object.entries(tested.packages)) {
  const range = manifest.peerDependencies[name];
  if (range && /^\d/.test(range))
    assert.equal(range, version, `${name}: peer ${range}, tested ${version}.`);
}

// Different commits share the same package version. Check what npm actually prepared.
async function checkUiCommit(directory) {
  const name = '@flamboyantengineer/ui-components';
  const installed = await read(join(directory, 'node_modules', name, 'package.json'));
  // npm can prepare a GitHub archive without a checkout or a gitHead stamp.
  const lock = await read(join(directory, 'node_modules', '.package-lock.json'));
  const resolved = lock.packages[`node_modules/${name}`].resolved;
  const expected = pins[name].split('#')[1];
  assert.equal(resolved.split('#')[1], expected, `Unexpected UI resolution in ${directory}`);
  if (installed.gitHead !== undefined) {
    assert.equal(installed.gitHead, expected, `Unexpected UI gitHead in ${directory}`);
  }
}

// Every copy of the shared packages in one walk of the installed tree, nested copies included.
async function collectCopies(directory, copies) {
  const modules = join(directory, 'node_modules');
  const entries = await readdir(modules, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const scoped = entry.name.startsWith('@');
    const names = scoped
      ? (await readdir(join(modules, entry.name))).map((each) => `${entry.name}/${each}`)
      : [entry.name];
    for (const each of names) {
      const path = join(modules, each);
      copies.get(each)?.push(path);
      await collectCopies(path, copies);
    }
  }
}

const consumer = await mkdtemp(join(tmpdir(), 'document-editor-consumer-'));
const store = await mkdtemp(join(tmpdir(), 'document-editor-store-'));
try {
  const { filename } = packTarball(root, consumer);
  const strict = ['--strict-peer-deps', '--no-audit', '--no-fund'];
  const dependencies = {
    [manifest.name]: 'file:' + join(consumer, filename),
    ...pins,
    ...tested.packages,
    katex: manifest.devDependencies.katex,
  };
  const storeOnly = { ...dependencies };
  for (const name of ['@y/y', 'lib0', '@flamboyantengineer/collaboration-tools']) {
    delete storeOnly[name];
  }
  await writeFile(
    join(store, 'package.json'),
    JSON.stringify({
      name: 'store-consumer',
      private: true,
      type: 'module',
      dependencies: storeOnly,
    }),
  );
  runNpm(['install', ...strict], { cwd: store, stdio: 'inherit' });
  await checkUiCommit(store);
  const omitted = new Map([
    ['@y/y', []],
    ['lib0', []],
  ]);
  await collectCopies(store, omitted);
  for (const [name, copies] of omitted) assert.deepEqual(copies, [], name);
  await checkSessionConsumer(store, manifest.name, false);
  await writeFile(
    join(consumer, 'package.json'),
    JSON.stringify({
      name: 'consumer',
      private: true,
      type: 'module',
      dependencies,
    }),
  );
  runNpm(['install', ...strict], { cwd: consumer, stdio: 'inherit' });
  await checkUiCommit(consumer);
  await rm(join(consumer, 'node_modules'), { recursive: true });
  runNpm(['ci', ...strict], { cwd: consumer, stdio: 'inherit' });
  await checkUiCommit(consumer);

  await checkSessionConsumer(consumer, manifest.name, true);
  const sharedCopies = new Map(tested.shared.map((name) => [name, []]));
  await collectCopies(consumer, sharedCopies);
  for (const [name, copies] of sharedCopies) {
    assert.equal(
      copies.length,
      1,
      `${name} is installed ${copies.length} times: ${copies.join(', ')}`,
    );
  }
  await writeFile(
    join(consumer, 'consumer.mjs'),
    `
    import assert from 'node:assert/strict';
    const client = await import('${manifest.name}');
    const engine = await import('${manifest.name}/engine');
    const pagination = await import('${manifest.name}/pagination');
    const document = await import('${manifest.name}/document');
    const model = await import('${manifest.name}/model');
    const host = await import('${manifest.name}/host');
    const formats = await import('${manifest.name}/import');
    const room = await import('${manifest.name}/room');
    const collab = await import('${manifest.name}/collab');
    assert.equal(typeof client.DocumentEditor, 'function');
    assert.equal(typeof client.TemplateWorkspace, 'function');
    assert.equal(typeof engine.createDocumentEditing, 'function');
    assert.equal(typeof pagination.createPagedProjection, 'function');
    assert.equal(typeof document.createStoredTable, 'function');
    assert.equal(typeof model.createDocumentSchema, 'function');
    assert.equal(typeof host.createMemoryHost, 'function');
    assert.equal(typeof formats.readMarkdown, 'function');
    assert.equal(typeof room.createRoomSession, 'function');
    assert.equal(typeof room.useRoomSession, 'function');
    assert.equal(typeof collab.createRoomChangeGuard, 'function');
    // The text layout engine's chunk, loaded behind \`textLayout: 'pretext'\`, imports the layout
    // library, so a host's bundler resolves it even with the option off: it comes with the package.
    const pretext = await import('@chenglou/pretext');
    assert.equal(typeof pretext.prepare, 'function');
    `,
  );
  execFileSync(process.execPath, [join(consumer, 'consumer.mjs')], {
    cwd: consumer,
    stdio: 'inherit',
  });
  console.log(
    `The packed package installs strictly beside the tested set, sharing ${tested.shared.length} packages.`,
  );
} finally {
  await rm(store, { recursive: true, force: true });
  await rm(consumer, { recursive: true, force: true });
}
