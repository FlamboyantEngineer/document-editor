import { EditorState, Plugin } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { deferred } from '../../test/deferred.js';
import { documentSchema } from '../../test/document-markup.js';
import type { ScriptRunnerAdapter } from '../host/index.js';
import { readDocumentFile, type StoredNode, writeDocumentFile } from '../model/index.js';
import { createDocumentEditing } from './document-editing.js';
import { listScriptBlocks } from './script-output.js';
import { findStaleScripts } from './script-staleness.js';
import { getScriptsState } from './script-state.js';
import { checkStaleScripts, createScripts, runScripts } from './scripts.js';

// Blocks whose outputs recorded the inputs given, null for none; the first `opening` have the
// stored policy of running on opening, which runs nothing.
function docWith(recorded: readonly (string | null)[], opening = 0) {
  return readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: recorded.map((inputs, index) => {
            const attrs: NonNullable<StoredNode['attrs']> = {
              id: `a000000${String(index + 1)}`,
              source: `s${String(index + 1)}`,
            };
            if (inputs) attrs.provenance = { inputs };
            if (index < opening) attrs.refresh = 'open';
            const output = { type: 'paragraph', content: [{ type: 'text', text: 'Out' }] };
            return { type: 'script', attrs, content: [output] };
          }),
        },
      ],
    },
    documentSchema,
  ).doc;
}

// A runner whose inputs key for each script is the one the map gives, failing for a missing one,
// and whose outputs record that key.
function keyedRunner(keys: Record<string, string>): ScriptRunnerAdapter {
  return {
    inputsKey: ({ source }) =>
      Promise.resolve(
        keys[source] === undefined
          ? { ok: false, error: { kind: 'unavailable' } }
          : { ok: true, value: keys[source] },
      ),
    run: ({ source }) =>
      Promise.resolve({
        ok: true,
        value: {
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Out' }] }],
          provenance: { inputs: keys[source] ?? null },
        },
      }),
  };
}

const stateOf = (view: EditorView) =>
  [...view.dom.querySelectorAll('[data-script-state]')].map((block) =>
    block.getAttribute('data-script-state'),
  );

describe('stale script output', () => {
  it('DOCE-OBJECTS-4.7 finds the outputs whose inputs key changed or was never recorded', async () => {
    const doc = docWith(['k1', 'old', null, 'k4']);
    const runner = keyedRunner({ s1: 'k1', s2: 'k2', s3: 'k3' });
    const document = writeDocumentFile(doc);
    await expect(findStaleScripts(doc, runner, { document })).resolves.toEqual([
      'a0000002',
      'a0000003',
    ]);
    await expect(findStaleScripts(doc, runner, { document, ids: ['a0000003'] })).resolves.toEqual([
      'a0000003',
    ]);
    const { run } = runner;
    await expect(findStaleScripts(doc, { run }, { document })).resolves.toEqual([]);
    const controller = new AbortController();
    controller.abort(new Error('Stopped'));
    await expect(
      findStaleScripts(doc, runner, { document, signal: controller.signal }),
    ).rejects.toThrow('Stopped');
  });

  it('DOCE-OBJECTS-4.7 gives the newer stale check precedence on the same document', async () => {
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ doc: docWith(['current']), plugins: [createScripts()] }),
    });
    const release = deferred<void>();
    const runner = keyedRunner({ s1: 'current' });
    const previous = checkStaleScripts(view, {
      ...runner,
      inputsKey: async () => {
        await release.promise;
        return { ok: true, value: 'old' };
      },
    });
    await checkStaleScripts(view, runner);
    release.resolve();
    expect(await previous).toEqual(['a0000001']);
    expect([...getScriptsState(view.state).stale]).toEqual([]);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.7 continues past a rejected key and honors cancellation with no matches', async () => {
    const doc = docWith(['old', 'old']);
    const file = writeDocumentFile(doc);
    const runner = keyedRunner({});
    const rejecting: ScriptRunnerAdapter = {
      ...runner,
      inputsKey: async ({ source }) => {
        if (source === 's1') throw new Error('Unavailable');
        return { ok: true, value: 'current' };
      },
    };
    await expect(findStaleScripts(doc, rejecting, { document: file })).resolves.toEqual([
      'a0000002',
    ]);
    const signal = AbortSignal.abort(new Error('Stopped'));
    await expect(findStaleScripts(doc, runner, { document: file, ids: [], signal })).rejects.toBe(
      signal.reason,
    );
  });

  it('DOCE-OBJECTS-4.7 marks stale blocks until they run again', async () => {
    const runner = keyedRunner({ s1: 'k1', s2: 'k2' });
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        doc: docWith(['k1', 'old']),
        plugins: createDocumentEditing(documentSchema),
      }),
    });
    await expect(checkStaleScripts(view, runner)).resolves.toEqual(['a0000002']);
    expect([...getScriptsState(view.state).stale]).toEqual(['a0000002']);
    expect(stateOf(view)).toEqual(['stale']);
    await runScripts(view, runner, { ids: ['a0000002'] });
    expect([...getScriptsState(view.state).stale]).toEqual([]);
    expect(listScriptBlocks(view.state.doc)[1]?.node.attrs.provenance).toEqual({ inputs: 'k2' });
    view.destroy();
  });

  it('DOCE-OBJECTS-4.7 preserves stale status when a plugin rejects the output transaction', async () => {
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        doc: docWith(['old']),
        plugins: [createScripts(), new Plugin({ filterTransaction: (tr) => !tr.docChanged })],
      }),
    });
    const runner = keyedRunner({ s1: 'current' });
    await checkStaleScripts(view, runner);
    const before = view.state.doc;
    await runScripts(view, runner);
    expect(view.state.doc).toBe(before);
    expect([...getScriptsState(view.state).stale]).toEqual(['a0000001']);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.7 preserves stale status when a run is cancelled', async () => {
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ doc: docWith(['old']), plugins: [createScripts()] }),
    });
    const runner = keyedRunner({ s1: 'current' });
    await checkStaleScripts(view, runner);
    const controller = new AbortController();
    const started = runScripts(view, runner, { signal: controller.signal });
    controller.abort(new Error('Stopped'));
    await expect(started).rejects.toThrow('Stopped');
    expect([...getScriptsState(view.state).stale]).toEqual(['a0000001']);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.7 ignores an older stale check that finishes after a successful run', async () => {
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ doc: docWith(['old']), plugins: [createScripts()] }),
    });
    const runner = keyedRunner({ s1: 'current' });
    const key = deferred<string>();
    const pending = checkStaleScripts(view, {
      ...runner,
      inputsKey: async () => ({ ok: true, value: await key.promise }),
    });
    await runScripts(view, runner);
    key.resolve('current');
    await pending;
    expect([...getScriptsState(view.state).stale]).toEqual([]);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.7 DOCE-OBJECTS-4.2 checks staleness as the view opens, running no script', async () => {
    const runner = keyedRunner({ s1: 'k1', s2: 'k2' });
    const ran: string[] = [];
    const watched: ScriptRunnerAdapter = {
      ...runner,
      run: (request, options) => {
        ran.push(request.source);
        return runner.run(request, options);
      },
    };
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({
        doc: docWith(['old', 'k2'], 1),
        plugins: [createScripts({ runner: watched })],
      }),
    });
    // The stored policy of running on opening has no effect: the block keeps its output, stale.
    await expect.poll(() => [...getScriptsState(view.state).stale]).toEqual(['a0000001']);
    expect(ran).toEqual([]);
    expect(listScriptBlocks(view.state.doc)[0]?.node.attrs.provenance).toEqual({ inputs: 'old' });
    expect(listScriptBlocks(view.state.doc)[0]?.node.attrs.refreshPolicy).toBe('open');
    view.destroy();
  });
});
