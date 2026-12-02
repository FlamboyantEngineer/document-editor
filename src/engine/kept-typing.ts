// Text a writer types into their own pending insertion while another reader rejects it, both at
// the same moment (DOCE-SUGGESTIONS-2.11). The shared document holds an insertion's formatting at
// its two ends: the rejection deletes the text and the ends with it, so the text typed between them
// arrives with no formatting at all and would read as accepted text nobody decided. The writer's
// editor, which sent it as part of the insertion, finds it left without it and marks it again, so
// it stays the writer's pending insertion.

import type { Fragment, Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { ReplaceStep } from 'prosemirror-transform';
import { addMarkInOrder } from '../model/index.js';
import { isRemoteTransaction } from './transaction-kind.js';

/** What keeping typed text needs from the editor. */
export interface KeptTypingOptions {
  /** The writer, as suggestions name their writers. */
  readonly author?: (() => string | null) | undefined;
  /** Whether a transaction came from elsewhere (`isRemoteTransaction` by default). */
  readonly isRemote?: ((tr: Transaction) => boolean) | undefined;
}

const keptTypingKey = new PluginKey('kept-typing');

const SUGGESTION_MARKS = new Set(['insertion', 'deletion']);

const isPlain = (node: ProseMirrorNode) =>
  node.isText && !node.marks.some((mark) => SUGGESTION_MARKS.has(mark.type.name));

// The writer's own insertions in a fragment, each with its text, and the text no one suggested.
function readInline(content: Fragment, author: string) {
  const own = new Map<string, { mark: Mark; text: string }>();
  let plain = '';
  content.forEach((node) => {
    if (isPlain(node)) plain += node.text ?? '';
    const mark = node.marks.find(
      (each) => each.type.name === 'insertion' && each.attrs.dataAuthor === author,
    );
    const id = mark ? String(mark.attrs.dataId ?? '') : '';
    if (!mark || !node.isText) return;
    const held = own.get(id);
    own.set(id, { mark: held?.mark ?? mark, text: `${held?.text ?? ''}${node.text ?? ''}` });
  });
  return { own, plain };
}

// Whether every character of `part` is in `whole`, in order.
function holdsInOrder(whole: string, part: string): boolean {
  let at = 0;
  for (let index = 0; index < whole.length && at < part.length; index += 1)
    if (whole[index] === part[at]) at += 1;
  return at >= part.length;
}

/** A run of the writer's text a change left without their insertion, where the change put it. */
interface Unmarked {
  readonly from: number;
  readonly to: number;
  readonly mark: Mark;
}

// The runs one replacement inside a text block left plain that were the writer's insertion before
// it, where it also left out some of that insertion's text: what a rejection does to text typed
// inside it. A replacement that brings the whole text back unmarked is an acceptance.
function unmarkedRuns(step: ReplaceStep, before: ProseMirrorNode, author: string): Unmarked[] {
  const $from = before.resolve(step.from);
  if (!$from.parent.isTextblock || !$from.sameParent(before.resolve(step.to))) return [];
  if (step.slice.openStart > 0 || step.slice.openEnd > 0) return [];
  const was = readInline(before.slice(step.from, step.to).content, author);
  const content = step.slice.content;
  const added = content.textBetween(0, content.size, '');
  const runs: Unmarked[] = [];
  let offset = step.from;
  step.slice.content.forEach((node) => {
    const typed = node.text ?? '';
    const start = offset;
    offset += node.nodeSize;
    if (!typed || !isPlain(node) || was.plain.includes(typed)) return;
    for (const { mark, text } of was.own.values()) {
      // An acceptance, or a change of other marks, brings back every character of the insertion
      // in order, in however many runs and with whatever others typed between them; only a
      // rejection leaves some of it out.
      if (holdsInOrder(added, text) || !text.includes(typed)) continue;
      runs.push({ from: start, to: start + typed.length, mark });
      return;
    }
  });
  return runs;
}

// The writer's runs a remote transaction left plain, mapped to its document.
function unmarkedBy(tr: Transaction, author: string): Unmarked[] {
  const runs: Unmarked[] = [];
  tr.steps.forEach((step, index) => {
    const before = tr.docs[index];
    if (!(step instanceof ReplaceStep) || !before) return;
    const after = tr.mapping.slice(index + 1);
    for (const run of unmarkedRuns(step, before, author)) {
      const from = after.map(run.from, 1);
      const to = after.map(run.to, -1);
      if (from < to) runs.push({ ...run, from, to });
    }
  });
  return runs;
}

/**
 * Marks again as the writer's pending insertion the text they typed into it that another reader's
 * rejection, made at the same moment, left plain (DOCE-SUGGESTIONS-2.11).
 */
export function createKeptTyping(options: KeptTypingOptions = {}): Plugin {
  const isRemote = options.isRemote ?? isRemoteTransaction;
  return new Plugin({
    key: keptTypingKey,
    appendTransaction(transactions, _before, state) {
      const author = options.author?.() ?? null;
      if (!author || !transactions.some((each) => each.docChanged && isRemote(each))) return null;
      const runs = transactions.flatMap((each, index) => {
        if (!each.docChanged || !isRemote(each)) return [];
        const later = transactions.slice(index + 1);
        const map = (pos: number, assoc: number) =>
          later.reduce((at, tr) => tr.mapping.map(at, assoc), pos);
        return unmarkedBy(each, author).map((run) => ({
          ...run,
          from: map(run.from, 1),
          to: map(run.to, -1),
        }));
      });
      if (!runs.some((run) => run.from < run.to)) return null;
      const tr = state.tr.setMeta('addToHistory', false);
      for (const run of runs) if (run.from < run.to) addMarkInOrder(tr, run, run.mark);
      return tr;
    },
  });
}
