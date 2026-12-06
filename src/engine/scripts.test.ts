import { undo } from 'prosemirror-history';
import { EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it, vi } from 'vitest';
import { deferred } from '../../test/deferred.js';
import { documentSchema } from '../../test/document-markup.js';
import {
  createMemoryHost,
  type HostCallOptions,
  type ScriptRunnerAdapter,
  type ScriptRunRequest,
} from '../host/index.js';
import {
  type DocumentFile,
  readDocumentFile,
  type StoredContent,
  writeDocumentFile,
} from '../model/index.js';
import { createDocumentEditing } from './document-editing.js';
import { listScriptBlocks } from './script-output.js';
import { getScriptsState, listScriptBlockStates } from './script-state.js';
import { insertScriptBlock, isScriptsBusyError, runScripts, setScriptSource } from './scripts.js';

const runner = {
  run: ({ source }: { source: string }) =>
    Promise.resolve(
      source === 'fail'
        ? { ok: false as const, error: { kind: 'unavailable' as const, message: 'Broken' } }
        : {
            ok: true as const,
            value: {
              content: [{ type: 'paragraph', content: [{ type: 'text', text: `Ran ${source}` }] }],
            },
          },
    ),
};

// A document of an introduction and a script block for each script, with ids counted from 1.
function viewWith(...scripts: string[]) {
  const blocks = scripts.map((source, index) => ({
    type: 'script',
    attrs: { id: `a000000${String(index + 1)}`, source },
  }));
  const doc = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Intro' }] }, ...blocks],
        },
      ],
    },
    documentSchema,
  ).doc;
  return new EditorView(document.createElement('div'), {
    state: EditorState.create({
      doc,
      plugins: createDocumentEditing(documentSchema),
    }),
  });
}

const outputText = (view: EditorView) =>
  listScriptBlocks(view.state.doc)[0]?.node.textContent ?? null;

const idOf = (view: EditorView) =>
  listScriptBlocks(view.state.doc)[0]?.node.firstChild?.attrs.dataId as unknown;

let release: () => void = () => undefined;

describe('script blocks', () => {
  it('DOCE-OBJECTS-4.1 inserts a script block and sets its script, stored with it', () => {
    const view = viewWith('one');
    const intro = view.state.doc.resolve(3);
    view.dispatch(view.state.tr.setSelection(TextSelection.near(intro)));
    expect(insertScriptBlock('two')(view.state, view.dispatch)).toBe(true);
    const added = listScriptBlocks(view.state.doc).find(
      (block) => block.node.attrs.script === 'two',
    );
    view.dispatch(
      view.state.tr.setSelection(NodeSelection.create(view.state.doc, added?.pos ?? 0)),
    );
    expect(setScriptSource('three')(view.state, view.dispatch)).toBe(true);
    const stored = writeDocumentFile(view.state.doc).sections[0]?.content ?? [];
    expect(
      stored.filter((node) => node.type === 'script').map((node) => node.attrs?.source),
    ).toEqual(['three', 'one']);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 runs the scripts into their outputs as one change, and records failures', async () => {
    const view = viewWith('one');
    const failed = await runScripts(view, runner, { now: () => new Date('2026-03-01T00:00:00Z') });
    expect(failed).toEqual([]);
    expect(outputText(view)).toBe('Ran one');
    expect(listScriptBlocks(view.state.doc)[0]?.node.attrs.renderedAt).toBe(
      '2026-03-01T00:00:00.000Z',
    );
    undo(view.state, view.dispatch);
    expect(outputText(view)).toBe('');
    setScriptSource('fail')(
      view.state.apply(
        view.state.tr.setSelection(
          NodeSelection.create(view.state.doc, listScriptBlocks(view.state.doc)[0]?.pos ?? 0),
        ),
      ),
      view.dispatch,
    );
    expect(await runScripts(view, runner)).toEqual(['a0000001']);
    expect(getScriptsState(view.state).failed.get('a0000001')).toBe('Broken');
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 writes the document once for a run of several scripts, and again once it changed', async () => {
    const view = viewWith('one', 'two', 'three');
    const asked: DocumentFile[] = [];
    const counting: ScriptRunnerAdapter = {
      run: (request) => {
        asked.push(request.document);
        // The writer types while the second script runs.
        if (asked.length === 2) view.dispatch(view.state.tr.insertText('x', 1));
        return runner.run(request);
      },
    };
    await runScripts(view, counting);
    expect(asked).toHaveLength(3);
    expect(asked[1]).toBe(asked[0]);
    expect(asked[2]).not.toBe(asked[1]);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 records an output it cannot read as a failure, and keeps the other outputs', async () => {
    const unread: StoredContent = [{ type: 'no-such-node' }];
    const odd = {
      run: ({ source }: { source: string }) =>
        source === 'unread'
          ? Promise.resolve({ ok: true as const, value: { content: unread } })
          : runner.run({ source }),
    };
    const view = viewWith('one', 'unread', 'two');
    expect(await runScripts(view, odd)).toEqual(['a0000002']);
    const { running, failed } = getScriptsState(view.state);
    expect([...running]).toEqual([]);
    expect(failed.get('a0000002')).toContain('no-such-node');
    expect(listScriptBlocks(view.state.doc).map((block) => block.node.textContent)).toEqual([
      'Ran one',
      '',
      'Ran two',
    ]);
    expect(view.dom.querySelectorAll('[data-script-state="error"]')).toHaveLength(1);
    expect(view.dom.querySelectorAll('[data-script-state="running"]')).toHaveLength(0);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 reports a bare table row and preserves the previous script output', async () => {
    const view = viewWith('one');
    await runScripts(view, runner);
    const before = view.state.doc;
    const content: StoredContent = [
      { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph' }] }] },
    ];
    const invalid = { run: () => Promise.resolve({ ok: true as const, value: { content } }) };
    await expect(runScripts(view, invalid)).resolves.toEqual(['a0000001']);
    expect(view.state.doc).toBe(before);
    expect(getScriptsState(view.state).failed.get('a0000001')).toContain('its block cannot hold');
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 records a runner that throws as a failure and ends the run', async () => {
    const broken = {
      run: ({ source }: { source: string }) => {
        if (source === 'throws') throw new Error('No runner');
        return runner.run({ source });
      },
    };
    const view = viewWith('throws', 'one');
    expect(await runScripts(view, broken)).toEqual(['a0000001']);
    expect(getScriptsState(view.state).failed.get('a0000001')).toBe('No runner');
    expect([...getScriptsState(view.state).running]).toEqual([]);
    expect(listScriptBlocks(view.state.doc)[1]?.node.textContent).toBe('Ran one');
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 refuses a run while another is in flight, and runs again once it ended', async () => {
    const slow = {
      run: async ({ source }: { source: string }) => {
        if (source === 'slow')
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        return runner.run({ source });
      },
    };
    const view = viewWith('slow', 'fail');
    const first = runScripts(view, slow, { ids: ['a0000001'] });
    const second = runScripts(view, slow, { ids: ['a0000002'] });
    await expect(second).rejects.toSatisfy(isScriptsBusyError);
    expect([...getScriptsState(view.state).running]).toEqual(['a0000001']);
    release();
    expect(await first).toEqual([]);
    expect([...getScriptsState(view.state).running]).toEqual([]);
    expect(await runScripts(view, slow, { ids: ['a0000002'] })).toEqual(['a0000002']);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 drops an answer whose inputs changed while it ran', async () => {
    let inputs = 'k1';
    const keyed = {
      inputsKey: () => Promise.resolve({ ok: true as const, value: inputs }),
      run: async ({ source }: { source: string }) => {
        const read = inputs;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        const ran = await runner.run({ source });
        return ran.ok ? { ...ran, value: { ...ran.value, provenance: { inputs: read } } } : ran;
      },
    };
    const view = viewWith('one');
    const changed = runScripts(view, keyed);
    await vi.waitFor(() => expect(getScriptsState(view.state).running.size).toBe(1));
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    inputs = 'k2';
    release();
    expect(await changed).toEqual([]);
    expect(outputText(view)).toBe('');
    const kept = runScripts(view, keyed);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    release();
    await kept;
    expect(outputText(view)).toBe('Ran one');
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 rechecks the document when it changes during the final inputs check', async () => {
    const gate = deferred<void>();
    const checking = deferred<void>();
    const view = viewWith('one');
    let calls = 0;
    const keyed: ScriptRunnerAdapter = {
      run: runner.run,
      inputsKey: async ({ document: file }) => {
        const value = file.sections[0]?.content[0]?.content?.[0]?.text ?? '';
        if (++calls === 2) {
          checking.resolve();
          await gate.promise;
        }
        return { ok: true, value };
      },
    };
    const pending = runScripts(view, keyed);
    await checking.promise;
    view.dispatch(view.state.tr.insertText('New ', TextSelection.atStart(view.state.doc).from));
    gate.resolve();
    expect(await pending).toEqual([]);
    expect(outputText(view)).toBe('');
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 keeps a result when an unrelated edit lands during its final key check', async () => {
    const gate = deferred<void>();
    const checking = deferred<void>();
    const view = viewWith('one');
    let calls = 0;
    const waiting = runScripts(view, {
      run: runner.run,
      inputsKey: async () => {
        if (++calls === 2) {
          checking.resolve();
          await gate.promise;
        }
        return { ok: true, value: 'same inputs' };
      },
    });
    await checking.promise;
    view.dispatch(view.state.tr.insertText('New ', TextSelection.atStart(view.state.doc).from));
    gate.resolve();
    expect(await waiting).toEqual([]);
    expect(outputText(view)).toBe('Ran one');
    expect(view.state.doc.textBetween(0, view.state.doc.content.size)).toContain('New Intro');
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 still calls the runner for a view with no script-state plugin', async () => {
    const view = viewWith('one', 'two');
    view.updateState(EditorState.create({ doc: view.state.doc }));
    const requests: string[] = [];
    await runScripts(view, {
      run: (request) => {
        requests.push(request.source);
        return runner.run(request);
      },
    });
    expect(requests).toEqual(['one', 'two']);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 runs against the same file snapshot used for its starting inputs key', async () => {
    const gate = deferred<void>();
    const checking = deferred<void>();
    const view = viewWith('one');
    const files: string[] = [];
    const keyed: ScriptRunnerAdapter = {
      inputsKey: async ({ document: file }) => {
        const text = file.sections[0]?.content[0]?.content?.[0]?.text ?? '';
        checking.resolve();
        await gate.promise;
        return { ok: true, value: text };
      },
      run: (request) => {
        files.push(request.document.sections[0]?.content[0]?.content?.[0]?.text ?? '');
        return runner.run(request);
      },
    };
    const pending = runScripts(view, keyed);
    await checking.promise;
    view.dispatch(view.state.tr.insertText('New ', TextSelection.atStart(view.state.doc).from));
    gate.resolve();
    await pending;
    expect(files).toEqual(['Intro']);
    expect(outputText(view)).toBe('');
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 keeps another block’s output when a final key lookup throws', async () => {
    const view = viewWith('one', 'two');
    let first = true;
    const keyed: ScriptRunnerAdapter = {
      run: runner.run,
      inputsKey: ({ source }) => {
        if (source === 'one') {
          if (!first) throw new Error('Key unavailable');
          first = false;
        }
        return Promise.resolve({ ok: true, value: source });
      },
    };
    expect(await runScripts(view, keyed)).toEqual(['a0000001']);
    expect(listScriptBlocks(view.state.doc).map(({ node }) => node.textContent)).toEqual([
      '',
      'Ran two',
    ]);
    expect(getScriptsState(view.state).failed.get('a0000001')).toBe('Key unavailable');
    view.destroy();
  });

  it.each(['swap', 'abort'] as const)(
    'DOCE-OBJECTS-4.6 skips a runner after %s during its initial key lookup',
    async (end) => {
      const gate = deferred<void>();
      const entered = deferred<void>();
      const view = viewWith('one');
      const other = viewWith('new');
      const controller = new AbortController();
      const asked: string[] = [];
      const pending = runScripts(
        view,
        {
          inputsKey: async () => {
            entered.resolve();
            await gate.promise;
            return { ok: true, value: 'key' };
          },
          run: (request) => {
            asked.push(request.source);
            return runner.run(request);
          },
        },
        { signal: controller.signal },
      );
      await entered.promise;
      if (end === 'swap') view.updateState(other.state);
      else controller.abort(new Error('Stopped'));
      gate.resolve();
      if (end === 'abort') await expect(pending).rejects.toBe(controller.signal.reason);
      else await pending;
      expect(asked).toEqual([]);
      view.destroy();
      other.destroy();
    },
  );

  it('DOCE-OBJECTS-4.2 stops asking the host once the view opens another document', async () => {
    const gate = deferred<void>();
    const entered = deferred<void>();
    const view = viewWith('one', 'two');
    const other = viewWith('new');
    const asked: string[] = [];
    const running = runScripts(view, {
      run: async (request) => {
        asked.push(request.source);
        entered.resolve();
        await gate.promise;
        return runner.run(request);
      },
    });
    await entered.promise;
    view.updateState(other.state);
    gate.resolve();
    await running;
    expect(asked).toEqual(['one']);
    expect(outputText(view)).toBe('');
    other.destroy();
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 drops the answers once the view is read-only or shows another document', async () => {
    const slow = {
      run: async ({ source }: { source: string }) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return runner.run({ source });
      },
    };
    let editable = true;
    const view = viewWith('one');
    view.setProps({ editable: () => editable });
    const readOnly = runScripts(view, slow);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    editable = false;
    view.setProps({ editable: () => editable });
    release();
    await readOnly;
    expect(outputText(view)).toBe('');
    editable = true;
    view.setProps({ editable: () => editable });
    const swapped = runScripts(view, slow);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    const other = viewWith('one');
    view.updateState(other.state);
    release();
    await swapped;
    expect(outputText(view)).toBe('');
    other.destroy();
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 keeps a new document’s run when the old run finishes with the same block ids', async () => {
    const first = deferred<void>();
    const next = deferred<void>();
    const view = viewWith('one');
    const original = runScripts(view, {
      run: async () => {
        await first.promise;
        return runner.run({ source: 'old' });
      },
    });
    const other = viewWith('one');
    view.updateState(other.state);
    const replacement = runScripts(view, {
      run: async () => {
        await next.promise;
        return runner.run({ source: 'new' });
      },
    });
    first.resolve();
    await original;
    expect(outputText(view)).toBe('');
    expect([...getScriptsState(view.state).running]).toEqual(['a0000001']);
    next.resolve();
    await replacement;
    expect(outputText(view)).toBe('Ran new');
    other.destroy();
    view.destroy();
  });

  it('DOCE-OBJECTS-4.2 gives an output the same element ids on every run, and leaves an identical rerun alone', async () => {
    const first = viewWith('one');
    const second = viewWith('one');
    await runScripts(first, runner);
    await runScripts(second, runner);
    expect(idOf(first)).toMatch(/^[0-9a-f]{8}$/);
    expect(idOf(second)).toBe(idOf(first));
    const before = first.state.doc;
    await runScripts(first, runner, { now: () => new Date('2027-01-01T00:00:00Z') });
    expect(first.state.doc).toBe(before);
    first.destroy();
    second.destroy();
  });

  it('DOCE-OBJECTS-4.2 compares an output without its element ids, but with its other attributes', async () => {
    let level = 1;
    const headings = {
      run: () =>
        Promise.resolve({
          ok: true as const,
          value: {
            content: [
              {
                type: 'heading',
                attrs: { level, id: 'ffffffff' },
                content: [{ type: 'text', text: 'Results' }],
              },
            ],
          },
        }),
    };
    const view = viewWith('one');
    await runScripts(view, headings);
    const before = view.state.doc;
    // Another id from the script is identity, not content.
    await runScripts(view, headings);
    expect(view.state.doc).toBe(before);
    level = 2;
    await runScripts(view, headings);
    expect(listScriptBlocks(view.state.doc)[0]?.node.firstChild?.attrs.level).toBe(2);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.3 refuses the writer editing an output, but not deleting the block', async () => {
    const view = viewWith('one');
    await runScripts(view, runner);
    const block = listScriptBlocks(view.state.doc)[0];
    if (!block) throw new Error('The document has a script block');
    // The editing plugins give the output's elements ids.
    expect(block.node.firstChild?.attrs.dataId).toMatch(/^[0-9a-f]{8}$/);
    view.dispatch(view.state.tr.insertText('x', block.pos + 3));
    expect(outputText(view)).toBe('Ran one');
    view.dispatch(view.state.tr.delete(block.pos, block.pos + block.node.nodeSize));
    expect(listScriptBlocks(view.state.doc)).toHaveLength(0);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.3 refuses the writer changing an attribute inside an output', async () => {
    const view = viewWith('one');
    await runScripts(view, {
      run: () =>
        Promise.resolve({
          ok: true as const,
          value: {
            content: [
              {
                type: 'heading',
                attrs: { level: 1 },
                content: [{ type: 'text', text: 'Results' }],
              },
            ],
          },
        }),
    });
    const levelOf = () =>
      listScriptBlocks(view.state.doc)[0]?.node.firstChild?.attrs.level as unknown;
    const at = (listScriptBlocks(view.state.doc)[0]?.pos ?? 0) + 1;
    view.dispatch(view.state.tr.setNodeAttribute(at, 'level', 3));
    expect(levelOf()).toBe(1);
    // The ids the editing plugins give an output's elements are not the writer's change.
    view.dispatch(view.state.tr.setNodeAttribute(at, 'dataId', '0000beef'));
    expect(listScriptBlocks(view.state.doc)[0]?.node.firstChild?.attrs.dataId).toBe('0000beef');
    view.destroy();
  });

  it('DOCE-OBJECTS-4.6 tells the runner why it runs, and records where an output came from', async () => {
    const purposes: string[] = [];
    const signals: (AbortSignal | undefined)[] = [];
    const recording = {
      run: ({ purpose, source }: ScriptRunRequest, options?: HostCallOptions) => {
        purposes.push(purpose);
        signals.push(options?.signal);
        return Promise.resolve({
          ok: true as const,
          value: {
            content: [{ type: 'paragraph', content: [{ type: 'text', text: source }] }],
            provenance: { source: 'lab', inputs: `key-${source}` },
            signatures: [{ person: 'p1' }],
          },
        });
      },
    };
    const view = viewWith('one');
    const controller = new AbortController();
    await runScripts(view, recording, { signal: controller.signal });
    await runScripts(view, recording, { purpose: 'preview' });
    expect(purposes).toEqual(['run', 'preview']);
    expect(signals).toEqual([controller.signal, undefined]);
    const block = listScriptBlocks(view.state.doc)[0]?.node;
    expect(block?.attrs.provenance).toEqual({ source: 'lab', inputs: 'key-one' });
    expect(block?.attrs.signatures).toEqual([{ person: 'p1' }]);
    // The same content and records again leave the document as it is.
    const before = view.state.doc;
    await runScripts(view, recording);
    expect(view.state.doc).toBe(before);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.6 keeps the provenance of an identical output, with no change, and the host fields it records', async () => {
    let run = 0;
    const audited = {
      run: () => {
        run += 1;
        return Promise.resolve({
          ok: true as const,
          value: {
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Same' }] }],
            provenance: { inputs: 'k', runId: `run-${String(run)}`, macros: [{ id: 'm1' }] },
          },
        });
      },
    };
    const view = viewWith('one');
    await runScripts(view, audited);
    const before = view.state.doc;
    const recorded = listScriptBlocks(before)[0]?.node.attrs.provenance as unknown;
    expect(recorded).toEqual({ inputs: 'k', runId: 'run-1', macros: [{ id: 'm1' }] });
    await runScripts(view, audited);
    expect(view.state.doc).toBe(before);
    const stored = writeDocumentFile(view.state.doc).sections[0]?.content ?? [];
    expect(stored.find((node) => node.type === 'script')?.attrs?.provenance).toEqual(recorded);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.3 lists the blocks with a status and the failure’s message', async () => {
    const view = viewWith('fail', 'one', 'two');
    await runScripts(view, runner, { ids: ['a0000001', 'a0000002'] });
    expect(
      listScriptBlockStates(view.state).map(({ id, status, message }) => ({ id, status, message })),
    ).toEqual([
      { id: 'a0000001', status: 'error', message: 'Broken' },
      { id: 'a0000003', status: 'empty', message: undefined },
    ]);
    view.destroy();
  });

  it('DOCE-HOST-1.11 DOCE-OBJECTS-4.2 renders what a host macro returns, and reports a failing or refused macro, keeping the output', async () => {
    // The host's own catalog, reached only through its runner: one macro it allows, one it refuses.
    const catalog = new Map<string, () => string>([['reviewers', () => 'Ada, Grace']]);
    const allowed = new Set(['reviewers']);
    let fails = false;
    const host = createMemoryHost({
      scripts: ({ source }) => {
        const name = /^macro\("(\w+)"\)$/.exec(source)?.[1] ?? '';
        if (!allowed.has(name)) throw new Error(`Macro ${name} is not allowed`);
        if (fails) throw new Error(`Macro ${name} failed`);
        const text = catalog.get(name)?.() ?? '';
        return [{ type: 'paragraph', content: [{ type: 'text', text }] }];
      },
    });
    if (!host.scripts) throw new Error('The host runs scripts.');
    const view = viewWith('macro("reviewers")', 'macro("salaries")');
    expect(await runScripts(view, host.scripts)).toEqual(['a0000002']);
    const [ran, refused] = listScriptBlocks(view.state.doc);
    expect(ran?.node.textContent).toBe('Ada, Grace');
    expect(refused?.node.childCount).toBe(0);
    expect(getScriptsState(view.state).failed.get('a0000002')).toBe(
      'Macro salaries is not allowed',
    );
    const stored = writeDocumentFile(view.state.doc);
    fails = true;
    expect(await runScripts(view, host.scripts, { ids: ['a0000001'] })).toEqual(['a0000001']);
    expect(getScriptsState(view.state).failed.get('a0000001')).toBe('Macro reviewers failed');
    expect(writeDocumentFile(view.state.doc)).toEqual(stored);
    view.destroy();
  });

  it('DOCE-OBJECTS-4.6 stops when the signal aborts, putting nothing in', async () => {
    const controller = new AbortController();
    const reason = new Error('Stopped');
    let calls = 0;
    const stopping = {
      run: ({ source }: ScriptRunRequest) => {
        calls += 1;
        controller.abort(reason);
        return runner.run({ source });
      },
    };
    const view = viewWith('one', 'two');
    await expect(runScripts(view, stopping, { signal: controller.signal })).rejects.toBe(reason);
    expect(calls).toBe(1);
    expect(outputText(view)).toBe('');
    expect([...getScriptsState(view.state).running]).toEqual([]);
    view.destroy();
  });
});
