// What the embed and reference statuses share: a plugin that asks the host, a pause after each
// change, about the things in the document it has not answered for yet, keeps the answers, and
// redraws the marks it derives from them. A change that only types or deletes text, or that a
// status says touches nothing it marks, moves the marks instead of drawing them again and asks the
// host nothing, so such changes never walk the whole document.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, Plugin, type PluginKey, type Transaction } from 'prosemirror-state';
import type { DecorationSet } from 'prosemirror-view';
import type { HostResult } from '../host/index.js';
import { isInlineTextOnly } from './transaction-kind.js';

/**
 * What a status keeps: the host's answers by key, those a refresh asks for again, the marks drawn
 * from them, and its refreshes.
 */
export interface HostStatusState<Answer> {
  readonly resolved: ReadonlyMap<string, Answer>;
  /** The answers a refresh asks for again, which keep their marks until the host answers anew. */
  readonly stale: ReadonlySet<string>;
  readonly decorations: DecorationSet;
  /** How many refreshes the host asked for: the view asks again at each. */
  readonly refreshes: number;
  /** How many changes drew the marks again: the view asks after each. */
  readonly draws: number;
}

/** How one status finds what to ask about, asks, and marks the document by the answers. */
interface HostStatusSpec<Item, Answer> {
  readonly key: PluginKey<HostStatusState<Answer>>;
  /** How long after a change the host is asked, in milliseconds. */
  readonly delay: number;
  /** The things in the document the host has not answered for yet, by key. */
  wanted(doc: ProseMirrorNode, resolved: ReadonlyMap<string, Answer>): Map<string, Item>;
  /** Asks the host, or returns null when it cannot be asked. */
  resolve(items: Item[], signal: AbortSignal): Promise<HostResult<(Answer | null)[]>> | null;
  /** The marks the answers give the document. */
  decorate(doc: ProseMirrorNode, resolved: ReadonlyMap<string, Answer>): DecorationSet;
  /**
   * Whether a change that only types or deletes text may still add something to mark, such as
   * pasted text carrying a mark the status reads. Without it, such a change only moves the marks.
   */
  addsMarked?: ((tr: Transaction) => boolean) | undefined;
  /**
   * Whether a change may change what the status asks about or marks. Without it, every change but
   * one that only types or deletes text may.
   */
  touches?: ((tr: Transaction) => boolean) | undefined;
  /** Told each time the host answers, with the answers by key. */
  onAnswered?: ((answered: ReadonlyMap<string, Answer | null>) => void) | undefined;
}

type Meta<Answer> = ReadonlyMap<string, Answer> | 'refresh';

// What the host status commands set on a transaction: the host's answers, or a refresh.
const isMeta = <Answer>(value: unknown): value is Meta<Answer> =>
  value === 'refresh' || value instanceof Map;

// The meta a transaction carries for a status, when it has one.
function metaOf<Answer>(tr: Transaction, key: PluginKey): Meta<Answer> | undefined {
  const given: unknown = tr.getMeta(key);
  return isMeta<Answer>(given) ? given : undefined;
}

function apply<Item, Answer>(
  spec: HostStatusSpec<Item, Answer>,
  tr: Transaction,
  value: HostStatusState<Answer>,
): HostStatusState<Answer> {
  const meta = metaOf<Answer>(tr, spec.key);
  if (!meta && !tr.docChanged) return value;
  const moved =
    (isInlineTextOnly(tr) && !spec.addsMarked?.(tr)) || (spec.touches && !spec.touches(tr));
  if (!meta && moved) {
    return { ...value, decorations: value.decorations.map(tr.mapping, tr.doc) };
  }
  const refresh = meta === 'refresh';
  const resolved = meta && !refresh ? new Map([...value.resolved, ...meta]) : value.resolved;
  const stale = refresh
    ? new Set(value.resolved.keys())
    : meta
      ? new Set([...value.stale].filter((each) => !meta.has(each)))
      : value.stale;
  const refreshes = value.refreshes + (refresh ? 1 : 0);
  const draws = value.draws + (tr.docChanged ? 1 : 0);
  const decorations = spec.decorate(tr.doc, resolved);
  return { resolved, stale, decorations, refreshes, draws };
}

// The answers a status still holds as current: those no refresh asks for again.
function freshOf<Answer>(value: HostStatusState<Answer> | undefined): ReadonlyMap<string, Answer> {
  if (!value) return new Map();
  if (!value.stale.size) return value.resolved;
  return new Map([...value.resolved].filter(([each]) => !value.stale.has(each)));
}

/** The plugin that asks the host after each change and marks the document by its answers. */
export function createHostStatus<Item, Answer>(
  spec: HostStatusSpec<Item, Answer>,
): Plugin<HostStatusState<Answer>> {
  const { key, delay } = spec;
  return new Plugin<HostStatusState<Answer>>({
    key,
    state: {
      init: (_config, state) => ({
        resolved: new Map(),
        stale: new Set(),
        decorations: spec.decorate(state.doc, new Map()),
        refreshes: 0,
        draws: 0,
      }),
      apply: (tr, value) => apply(spec, tr, value),
    },
    view(view) {
      const owner = view.dom.ownerDocument.defaultView;
      let timer = 0;
      let controller: AbortController | null = null;
      const check = () => {
        const asked = key.getState(view.state);
        const wanted = spec.wanted(view.state.doc, freshOf(asked));
        if (!wanted.size || !owner) return;
        controller?.abort();
        controller = new owner.AbortController();
        const { signal } = controller;
        const keys = [...wanted.keys()];
        spec.resolve([...wanted.values()], signal)?.then(
          (result) => {
            if (signal.aborted || view.isDestroyed || !result.ok) return;
            // A direct host answer or a removed citation can settle an item while this batch is in flight.
            const current = key.getState(view.state);
            const stillWanted =
              current === asked ? wanted : spec.wanted(view.state.doc, freshOf(current));
            const answered = new Map<string, Answer | null>();
            keys.forEach((each, index) => {
              if (stillWanted.has(each)) answered.set(each, result.value[index] ?? null);
            });
            if (!answered.size) return;
            view.dispatch(view.state.tr.setMeta(key, answered).setMeta('addToHistory', false));
            spec.onAnswered?.(answered);
          },
          () => undefined,
        );
      };
      const schedule = () => {
        owner?.clearTimeout(timer);
        timer = owner?.setTimeout(check, delay) ?? 0;
      };
      schedule();
      return {
        update(current, previous) {
          const now = key.getState(current.state);
          const before = key.getState(previous);
          // A change that only moved the marks adds nothing to ask about.
          if (now?.refreshes !== before?.refreshes) {
            controller?.abort();
            schedule();
          } else if (now?.draws !== before?.draws) schedule();
        },
        destroy() {
          owner?.clearTimeout(timer);
          controller?.abort();
        },
      };
    },
    props: { decorations: (state) => key.getState(state)?.decorations ?? null },
  });
}

/**
 * Asks the host for every answer again, and marks the document by its new answers; until it answers,
 * or when it fails, the marks stay as they were.
 */
export function refreshHostStatus<Answer>(key: PluginKey<HostStatusState<Answer>>): Command {
  return (state, dispatch) => {
    if (!key.getState(state)) return false;
    dispatch?.(state.tr.setMeta(key, 'refresh').setMeta('addToHistory', false));
    return true;
  };
}

/** Records answers of the host, as the plugin does with what the host answers. */
export function recordHostStatus<Answer>(
  key: PluginKey<HostStatusState<Answer>>,
  answered: ReadonlyMap<string, Answer>,
): Command {
  return (state, dispatch) => {
    if (!key.getState(state)) return false;
    dispatch?.(state.tr.setMeta(key, answered).setMeta('addToHistory', false));
    return true;
  };
}
