// Reading and deciding suggestions: the suggestions a document holds, each with what it inserts
// and deletes, and commands that accept or reject them. A suggestion's parts are its marks and
// blocks: those that share an id, and those discussed in the same comment thread.

import type { MarkType, Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, PluginKey, type Transaction } from 'prosemirror-state';
import { isFields, isString } from '../utils/value-guards.js';
import { keepAuthor } from './accepted-credit.js';
import type { SuggestedFormat } from './format-change-marks.js';
import { type BreakChange, breakOf, joinBreak, setBreak } from './suggested-breaks.js';
import { goesWithBlocks } from './suggested-containers.js';
import { decideFormatting } from './suggested-formatting.js';
import { keepSuggestedBlock, type ReplacedBlocks } from './suggested-split.js';
import { type Collecting, collectPiece, startCollecting } from './suggestion-collecting.js';
import { objectText, type SuggestedObject } from './suggestion-objects.js';
import { keyOf, type Piece, piecesOf, text } from './suggestion-pieces.js';
import { suggestionsKey } from './suggestions.js';

/** One suggestion: the text it inserts and deletes, and who suggested it. */
export interface Suggestion {
  readonly id: string;
  readonly author: string | null;
  /** The comment thread the suggestion is discussed in, when it has one. */
  readonly thread: string | null;
  readonly from: number;
  readonly to: number;
  /** The text it inserts and the text it deletes, a line break between different blocks' text. */
  readonly inserted: string;
  readonly deleted: string;
  /** Whether it changes formatting: text marks, or a block's type or attributes. */
  readonly formatted: boolean;
  /** What it does to each type of formatting it changes, once each (DOCE-COMMENTS-2.49). */
  readonly formats: readonly SuggestedFormat[];
  /** What it adds or deletes that is not text, in reading order (DOCE-COMMENTS-2.48). */
  readonly objects: readonly SuggestedObject[];
  /** The paragraph breaks it adds or takes away, in reading order (DOCE-SUGGESTIONS-1.4). */
  readonly breaks: readonly BreakChange[];
}

// Joins the keys of parts that belong together, by the thread they share. A part with no id of its
// own takes its thread's name as its suggestion's id, so it joins the parts whose id is that name:
// two suggestions never share an id.
function joinParts(pieces: readonly Piece[]): (key: string) => string {
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    let root = key;
    for (let up = parent.get(root); up !== undefined; up = parent.get(root)) {
      const next = parent.get(up) ?? up;
      parent.set(root, next);
      root = next;
    }
    return root;
  };
  for (const piece of pieces) {
    if (!piece.thread) continue;
    const [a, b] = [find(piece.key), find(`thread:${piece.thread}`)];
    if (a !== b) parent.set(b, a);
    const named = find(`id:${piece.thread}`);
    if (named !== find(piece.key)) parent.set(named, find(piece.key));
  }
  return find;
}

/** The suggestions of a document, and the suggestion each part key belongs to. */
interface SuggestionIndex {
  readonly suggestions: readonly Suggestion[];
  /** The suggestion id of a part key. */
  readonly ofKey: ReadonlyMap<string, string>;
  /** The part keys of each suggestion. */
  readonly keysOf: ReadonlyMap<string, ReadonlySet<string>>;
  /** Each suggestion's inserted and deleted text without the line breaks between its blocks. */
  readonly unbroken: ReadonlyMap<string, { readonly inserted: string; readonly deleted: string }>;
}

// Each document's index, made once: the margin, the panel and the editor ask for the same
// document's suggestions many times on each change.
const indexes = new WeakMap<ProseMirrorNode, SuggestionIndex>();

function indexSuggestions(doc: ProseMirrorNode): SuggestionIndex {
  let index = indexes.get(doc);
  if (!index) {
    index = buildIndex(doc);
    Object.freeze(index.suggestions);
    indexes.set(doc, index);
  }
  return index;
}

function buildIndex(doc: ProseMirrorNode): SuggestionIndex {
  const pieces = piecesOf(doc);
  const find = joinParts(pieces);
  const groups = new Map<string, Collecting>();
  for (const piece of pieces) {
    const root = find(piece.key);
    const entry = groups.get(root) ?? startCollecting(piece);
    entry.keys.add(piece.key);
    groups.set(root, entry);
    collectPiece(entry, piece, doc);
  }
  const suggestions: Suggestion[] = [];
  const ofKey = new Map<string, string>();
  const keysOf = new Map<string, ReadonlySet<string>>();
  const unbroken = new Map<string, { inserted: string; deleted: string }>();
  const shown = objectText(doc);
  for (const entry of groups.values()) {
    const id = entry.id ?? entry.firstThreadId ?? '';
    const { author, thread, from, to, inserted, deleted, formatted, formats, breaks } = entry;
    const objects = entry.objects.map(({ change, node }) =>
      Object.freeze({ change, type: node.type.name, text: shown(node) }),
    );
    suggestions.push({
      id,
      author,
      thread,
      from,
      to,
      inserted,
      deleted,
      formatted,
      formats,
      objects,
      breaks,
    });
    for (const key of entry.keys) ofKey.set(key, id);
    keysOf.set(id, entry.keys);
    unbroken.set(id, entry.unbroken);
  }
  suggestions.sort((a, b) => a.from - b.from);
  return { suggestions, ofKey, keysOf, unbroken };
}

/**
 * The suggestions in a document, in reading order. Parts discussed in the same comment thread are
 * one suggestion, whatever their ids, and a part with no id of its own is its thread's.
 */
export function listSuggestions(doc: ProseMirrorNode): readonly Suggestion[] {
  return indexSuggestions(doc).suggestions;
}

/**
 * The id of the suggestion a part id belongs to: parts with other ids discussed in the same comment
 * thread are one suggestion, which takes its first part's id.
 */
export function suggestionOfPart(doc: ProseMirrorNode, partId: string): string | undefined {
  return indexSuggestions(doc).ofKey.get(`id:${partId}`);
}

/**
 * A suggestion's inserted and deleted text as it reads without the line breaks between its blocks,
 * which a suggested paragraph break inside it adds (DOCE-SUGGESTIONS-1.4); a code block's own line
 * feeds stay. Empty for a suggestion the document does not hold.
 */
export function unbrokenTextOf(
  doc: ProseMirrorNode,
  id: string,
): { readonly inserted: string; readonly deleted: string } {
  return indexSuggestions(doc).unbroken.get(id) ?? { inserted: '', deleted: '' };
}

/**
 * Who made a suggestion: its writer, or, for a suggestion no writer is recorded on, the writer of
 * the thread it is discussed in.
 */
export function findSuggestionAuthor(
  suggestion: Suggestion,
  threadAuthor: (thread: string) => string | null | undefined,
): string | null {
  if (suggestion.author) return suggestion.author;
  return suggestion.thread ? (threadAuthor(suggestion.thread) ?? null) : null;
}

/** Whether a reader accepts or rejects a suggestion. */
export type SuggestionDecision = 'accept' | 'reject';

/** A suggestion decided with another, because that decision removed its text. */
export interface DependentSuggestion {
  readonly suggestion: Suggestion;
  /** The decided suggestion whose decision removed it. */
  readonly dependsOn: string;
}

/** What a decision decided, each suggestion as it was before. */
export interface SuggestionDecisionReport {
  readonly decision: SuggestionDecision;
  /** The suggestions the reader decided. */
  readonly suggestions: readonly Suggestion[];
  /** Other suggestions the decision removed, such as those inside a rejected insertion. */
  readonly dependents: readonly DependentSuggestion[];
}

const decisionKey = new PluginKey<SuggestionDecisionReport>('suggestion-decision');

const isDecisionReport = (value: unknown): value is SuggestionDecisionReport =>
  isFields(value) && isString(value.decision) && Array.isArray(value.suggestions);

/** The decision a transaction made, when it decided suggestions (`decideSuggestions`). */
export function getSuggestionDecision(tr: Transaction): SuggestionDecisionReport | null {
  const report: unknown = tr.getMeta(decisionKey);
  return isDecisionReport(report) ? report : null;
}

/** Which suggestions `decideSuggestions` decides, and how. */
export interface DecideOptions {
  /** The ids of the suggestions to decide; every one by default. */
  readonly ids?: ReadonlySet<string> | null | undefined;
  /** Who opened a thread, for the writer of a suggestion that records none. */
  readonly threadAuthor?: ((thread: string) => string | null | undefined) | undefined;
  /**
   * Who decides, as suggestions name their writers: generated text they accept is credited to
   * them, still marked as generated. Unknown by default, when accepted text keeps its writer.
   */
  readonly decider?: string | null | undefined;
}

// The suggestions the decision removed besides those decided, each with the decided one it was in.
function dependentsOf(
  before: SuggestionIndex,
  after: ProseMirrorNode,
  decided: readonly Suggestion[],
): DependentSuggestion[] {
  if (decided.length === before.suggestions.length) return [];
  const left = new Set(piecesOf(after).map((piece) => piece.key));
  const chosen = new Set(decided.map((each) => each.id));
  const dependents: DependentSuggestion[] = [];
  for (const suggestion of before.suggestions) {
    if (chosen.has(suggestion.id)) continue;
    const keys = before.keysOf.get(suggestion.id) ?? new Set<string>();
    if ([...keys].some((key) => left.has(key))) continue;
    const around =
      decided.find((each) => each.from <= suggestion.from && suggestion.to <= each.to) ??
      decided.find((each) => each.from < suggestion.to && suggestion.from < each.to);
    if (around) dependents.push({ suggestion, dependsOn: around.id });
  }
  return dependents;
}

// Removes the decided ranges, from the end, then joins the blocks whose decided break goes, last
// and from the end too, so a join moves no range or block before it.
function removeAndJoin(tr: Transaction, ranges: [number, number][], joins: number[]) {
  const removing = tr.steps.length;
  for (const [from, to] of ranges.reverse()) {
    try {
      tr.delete(from, to);
    } catch {
      // A block its parent cannot do without stays; its marks are already decided.
    }
  }
  const shifted = tr.mapping.slice(removing);
  for (const pos of joins.reverse()) {
    const at = shifted.mapResult(pos, 1);
    if (!at.deleted) joinBreak(tr, at.pos);
  }
}

/**
 * Accepts or rejects suggestions, every one or those with the given ids: accepting keeps what a
 * suggestion inserts, attributed to its writer (generated text to the `decider`, still marked as
 * generated), and removes what it deletes; rejecting the reverse.
 * A decided paragraph break clears its record or joins its block into the one before.
 * Returns what it decided, which the transaction also carries (`getSuggestionDecision`), or null
 * when the document did not change.
 */
export function decideSuggestions(
  tr: Transaction,
  decision: SuggestionDecision,
  options: DecideOptions = {},
): SuggestionDecisionReport | null {
  return resolveSuggestions(tr, decision, options);
}

/** The displayed reading changes no authorship. Only a committed decision awards credit. */
export function decideForReading(tr: Transaction, decision: SuggestionDecision): void {
  resolveSuggestions(tr, decision, { reading: true });
}

function resolveSuggestions(
  tr: Transaction,
  decision: SuggestionDecision,
  options: DecideOptions & { reading?: boolean },
): SuggestionDecisionReport | null {
  const ids = options.ids ?? null;
  const decider = options.decider ?? null;
  const { insertion, deletion } = tr.doc.type.schema.marks;
  if (!insertion || !deletion) return null;
  const before = indexSuggestions(tr.doc);
  const decided = ids ? before.suggestions.filter((each) => ids.has(each.id)) : before.suggestions;
  if (!decided.length) return null;
  const authors = new Map(
    decided.map((each) => [
      each.id,
      findSuggestionAuthor(each, options.threadAuthor ?? (() => null)),
    ]),
  );
  const chosenOf = (key: string | null) => {
    const id = key === null ? undefined : before.ofKey.get(key);
    return id !== undefined && authors.has(id) ? id : null;
  };
  const [kept, removed] = decision === 'accept' ? [insertion, deletion] : [deletion, insertion];
  const removedKind = decision === 'accept' ? 'deletion' : 'insertion';
  const deciding = { kept, removed, chosenOf, authors, decider, reading: options.reading };
  const formatting = {
    reject: decision === 'reject',
    chosen: (id: string | null, thread: string | null) => chosenOf(keyOf(id, thread)) !== null,
  };
  const ranges: [number, number][] = [];
  const replaced: ReplacedBlocks = new Map();
  const joins: number[] = [];
  const start = tr.steps.length;
  const goes = (node: ProseMirrorNode) =>
    node.attrs.suggestionSplitKind === removedKind &&
    chosenOf(keyOf(text(node.attrs.suggestionSplitId), null)) !== null;
  tr.doc.descendants((node, pos) => {
    if (goesWithBlocks(node, goes)) {
      ranges.push([pos, pos + node.nodeSize]);
      return false;
    }
    const pending = breakOf(node);
    if (pending && chosenOf(keyOf(pending.id, null))) {
      // Accepting a break taken away, or rejecting one added, joins the block into the one before.
      if ((pending.change === 'delete') === (decision === 'accept')) joins.push(pos);
      else setBreak(tr, pos, null);
    }
    const kind: unknown = node.attrs.suggestionSplitKind;
    const split = text(node.attrs.suggestionSplitId);
    if (kind && chosenOf(keyOf(split, null))) {
      if (kind === removedKind) {
        ranges.push([pos, pos + node.nodeSize]);
        // A joined block takes the first of the blocks it joins.
        if (split && decision === 'accept' && !replaced.has(split)) replaced.set(split, node.attrs);
        return false;
      }
      keepSuggestedBlock(tr, { node, pos }, replaced);
    }
    decideFormatting(tr, { node, pos }, formatting);
    if (!node.isInline) return true;
    if (decideText(tr, { node, pos }, deciding)) ranges.push([pos, pos + node.nodeSize]);
    return false;
  });
  removeAndJoin(tr, ranges, joins);
  if (tr.steps.length === start) return null;
  const report: SuggestionDecisionReport = {
    decision,
    suggestions: decided,
    dependents: dependentsOf(before, tr.doc, decided),
  };
  tr.setMeta(decisionKey, report);
  return report;
}

interface DecidingText {
  readonly reading: boolean | undefined;
  readonly kept: MarkType;
  readonly removed: MarkType;
  /** The chosen suggestion a mark's key belongs to, or null. */
  readonly chosenOf: (key: string | null) => string | null;
  readonly authors: ReadonlyMap<string, string | null>;
  readonly decider: string | null;
}

// Decides the suggestion marks of an inline node: removes the kept kind's marks, crediting kept
// insertions to their writer, and says whether the node goes. Text two writers inserted or
// deleted alike carries two marks of a kind: the first writer keeps the credit, and it goes once.
function decideText(
  tr: Transaction,
  { node, pos }: { node: ProseMirrorNode; pos: number },
  { kept, removed, chosenOf, authors, decider, reading }: DecidingText,
): boolean {
  let [credited, goes] = [reading || kept.name !== 'insertion', false];
  for (const mark of node.marks) {
    if (mark.type !== kept && mark.type !== removed) continue;
    const id = chosenOf(keyOf(text(mark.attrs.dataId), text(mark.attrs.commentId)));
    if (id === null) continue;
    goes ||= mark.type === removed;
    if (mark.type !== kept) continue;
    tr.removeMark(pos, pos + node.nodeSize, mark);
    if (credited) continue;
    keepAuthor(tr, { node, pos }, { author: authors.get(id) ?? null, decider });
    credited = true;
  }
  return goes;
}

function decide(decision: SuggestionDecision, ids: ReadonlySet<string> | null): Command {
  return (state, dispatch) => {
    const tr = state.tr.setMeta(suggestionsKey, 'decide');
    if (!decideSuggestions(tr, decision, { ids })) return false;
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/** Accepts one suggestion. */
export const acceptSuggestion = (id: string): Command => decide('accept', new Set([id]));
/** Rejects one suggestion. */
export const rejectSuggestion = (id: string): Command => decide('reject', new Set([id]));
/** Accepts every suggestion. */
export const acceptAllSuggestions: Command = decide('accept', null);
/** Rejects every suggestion. */
export const rejectAllSuggestions: Command = decide('reject', null);
