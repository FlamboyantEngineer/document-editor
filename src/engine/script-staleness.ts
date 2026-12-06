// Stale script output: an output records the key of the inputs its script read (`provenance.inputs`),
// and the runner gives the key of what the script would read now; an output whose key differs, or
// that records none, is stale. A runner that gives no keys finds none stale.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { hostResult } from '../host/host-result.js';
import type { ScriptRunnerAdapter } from '../host/index.js';
import { type DocumentFile, writeDocumentFile } from '../model/index.js';
import { isFields, isString } from '../utils/value-guards.js';
import { listScriptBlocks, type ScriptOutput } from './script-output.js';

// The inputs key an output recorded, or null for none.
function recordedInputs(node: ProseMirrorNode): string | null {
  const provenance: unknown = node.attrs.provenance;
  const inputs = isFields(provenance) ? provenance.inputs : null;
  return isString(inputs) ? inputs : null;
}

/**
 * The ids of the script blocks of a document, or of those with the ids given, whose output is
 * stale, asking the runner for each script's inputs key against the document as stored
 * (`document`). A key the runner fails to give leaves its block as it is, not stale.
 */
export async function findStaleScripts(
  doc: ProseMirrorNode,
  runner: ScriptRunnerAdapter,
  {
    document,
    ids,
    signal,
  }: {
    document: DocumentFile;
    ids?: readonly string[] | undefined;
    signal?: AbortSignal | undefined;
  },
): Promise<string[]> {
  signal?.throwIfAborted();
  const { inputsKey } = runner;
  if (!inputsKey) return [];
  const stale: string[] = [];
  for (const block of listScriptBlocks(doc)) {
    if (ids && !ids.includes(block.id)) continue;
    const source = String(block.node.attrs.script ?? '');
    const request = { blockId: block.id, source, document };
    // A failed lookup leaves this block alone. Later blocks can still return a key.
    const key = await hostResult(() => inputsKey.call(runner, request, { signal }));
    if (key.ok && key.value !== recordedInputs(block.node)) stale.push(block.id);
    signal?.throwIfAborted();
  }
  return stale;
}

// Recheck every produced output against one version of the document.
export async function currentScriptOutputs(
  doc: ProseMirrorNode,
  outputs: Map<string, ScriptOutput>,
  {
    runner,
    failed,
    signal,
  }: {
    runner: ScriptRunnerAdapter;
    failed: Map<string, string>;
    signal?: AbortSignal | undefined;
  },
): Promise<Map<string, ScriptOutput>> {
  const { inputsKey } = runner;
  if (!inputsKey || !outputs.size) return outputs;
  const document = writeDocumentFile(doc);
  const kept = new Map<string, ScriptOutput>();
  for (const { id, node } of listScriptBlocks(doc)) {
    const output = outputs.get(id);
    if (!output || output.script !== node.attrs.script) continue;
    const request = { blockId: id, source: output.script, document };
    const key = await hostResult(() => inputsKey.call(runner, request, { signal }));
    signal?.throwIfAborted();
    if (output.inputs === undefined || (key.ok && key.value === output.inputs))
      kept.set(id, output);
    else if (!key.ok && key.error.kind === 'unavailable') failed.set(id, key.error.message ?? '');
  }
  return kept;
}
