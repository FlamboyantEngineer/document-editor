// Exercise the packed declarations and every static and dynamic import of a minimal host in its
// own installation. The store installation has neither shared-room peer (DOCE-ENTRY-2.7).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import ts from 'typescript';
import webpackModule from 'webpack';

const roomPeer = /(?:^|\/)node_modules\/(?:@y\/y|lib0)\//u;

function checkTypes(file, room) {
  const program = ts.createProgram([file], {
    module: ts.ModuleKind.NodeNext,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    skipLibCheck: true,
    types: [],
    noEmit: true,
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(
    diagnostics.length,
    0,
    diagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n'),
  );
  if (!room) {
    for (const source of program.getSourceFiles()) {
      const path = source.fileName.replaceAll('\\', '/');
      assert.doesNotMatch(path, roomPeer);
      if (!path.includes('/document-editor/dist/')) continue;
      for (const dependency of ts.preProcessFile(source.text).importedFiles) {
        assert.doesNotMatch(dependency.fileName, /^(?:@y\/y|lib0)(?:\/|$)/u, path);
      }
    }
  }
}

async function checkWebpack(directory, entry) {
  const modules = join(directory, 'node_modules');
  const compiler = webpackModule.webpack({
    mode: 'production',
    context: directory,
    entry,
    output: { path: join(directory, 'out') },
    devtool: false,
    resolve: {
      modules: [modules],
      alias: { '#default-font': join(modules, '@mathjax/mathjax-stix2-font/mjs') },
    },
    optimization: { minimize: false },
  });
  try {
    await new Promise((resolve, reject) => {
      compiler.run((error, stats) => {
        if (error) reject(error);
        else if (!stats || stats.hasErrors())
          reject(new Error(stats?.toString({ all: false, errors: true }) ?? 'No webpack result'));
        else resolve(undefined);
      });
    });
  } finally {
    await new Promise((resolve, reject) => {
      compiler.close((error) => (error ? reject(error) : resolve(undefined)));
    });
  }
}

/** The room host has no provider, so opening must fail cleanly. The store opens its seed. */
export async function checkSessionConsumer(directory, name, room) {
  const entry = join(directory, 'session.mjs');
  const typed = join(directory, 'session.mts');
  const source = `
    import { ${room ? 'createRoomSession' : 'createDocumentSession'} } from '${name}${room ? '/room' : ''}';
    import { createMemoryHost } from '${name}/host';
    import { countDocumentWords } from '${name}/engine';
    import { getPageMetrics } from '${name}/pagination';
    const documentId = 'd';
    const host = createMemoryHost({
      documents: [{ id: documentId, content: { formatVersion: 1, sections: [{ name: null, content: [] }] } }],
    });
    const session = ${room ? 'createRoomSession({ host, documentId })' : "createDocumentSession({ mode: 'store', host, documentId })"};
    if (await session.ready !== ${room ? 'false' : 'true'}) throw new Error('Unexpected readiness.');
    const state = session.document.get()?.state;
    if (!state && !${room}) throw new Error('Missing store document.');
    if (state && (countDocumentWords(state).words !== 0 || getPageMetrics(state) !== null))
      throw new Error('Unexpected initial document.');
    session.close();
  `;
  await writeFile(entry, source);
  await writeFile(typed, source);
  checkTypes(typed, room);
  execFileSync(process.execPath, [entry], { cwd: directory, stdio: 'inherit' });
  const result = await build({
    absWorkingDir: directory,
    entryPoints: [entry],
    bundle: true,
    write: false,
    metafile: true,
    platform: 'browser',
    format: 'esm',
  });
  const inputs = Object.keys(result.metafile.inputs);
  assert.equal(
    inputs.some((path) => roomPeer.test(path.replaceAll('\\', '/'))),
    room,
  );
  await checkWebpack(directory, entry);
}
