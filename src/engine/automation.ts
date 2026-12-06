// The automation API: how an agent or a script changes a live document by element id, as one change
// the writer can undo, directly or as suggestions, attributed to who made it. A batch is checked
// whole before it is handed back: an element that is gone, a range whose text is no longer what the
// caller read, or a locked position refuses it.

import type { AttributeSpec, Mark, Node as ProseMirrorNode, Schema } from 'prosemirror-model';
import { type EditorState, PluginKey, type Transaction } from 'prosemirror-state';
import { kindProblem } from '../model/format/document-format-attrs.js';
import { readStoredContent, type StoredNode } from '../model/index.js';
import { EMPTY_AI_SESSION } from '../model/schema/dom-attributes.js';
import { identityAttributesOf } from '../model/schema/element-attributes.js';
import { isEmbed } from '../model/schema/embed-nodes.js';
import { isFields, isString, type JsonValue } from '../utils/value-guards.js';
import {
  type EditAddress,
  type FoundElement,
  textOf,
  textRange,
  wholeElement,
} from './automation-address.js';
import { isReviewMark } from './clipboard-copies.js';
import { anchorCommentRanges } from './comments.js';
import { editLockKey, touchesLock } from './edit-lock.js';
import { createElementId } from './element-ids.js';
import { isHostContentAt } from './host-content.js';
import { suggestTransaction } from './suggestions.js';

/** Who makes a change. */
export interface Actor {
  readonly id: string;
  readonly kind: 'human' | 'agent' | 'system';
  /** The agent's session, recorded with what it writes. */
  readonly session?: string | undefined;
}

/** One change of a batch. */
export type AutomationEdit =
  | { readonly op: 'insertText'; readonly at: EditAddress; readonly text: string }
  | { readonly op: 'replaceText'; readonly at: EditAddress; readonly text: string }
  | { readonly op: 'deleteText'; readonly at: EditAddress }
  | {
      readonly op: 'comment';
      /** The text the thread is on: one range, or several, in one element or more. */
      readonly at: EditAddress | readonly EditAddress[];
      readonly text: string;
    }
  | {
      readonly op: 'insertBlocks';
      readonly before?: string | undefined;
      readonly after?: string | undefined;
      readonly content: readonly StoredNode[];
    }
  | {
      readonly op: 'replaceBlock';
      readonly elementId: string;
      readonly content: readonly StoredNode[];
    }
  | { readonly op: 'deleteBlock'; readonly elementId: string }
  | {
      readonly op: 'setAttrs';
      readonly elementId: string;
      readonly attrs: { readonly [attr: string]: JsonValue };
    };

/** How a batch is made. */
export interface AutomationOptions {
  readonly actor: Actor;
  /** `direct` changes the document; `suggest` records the changes as suggestions by the actor. */
  readonly mode: 'direct' | 'suggest';
  /** Makes fresh ids for comment threads and suggestions; random by default. */
  readonly newId?: (() => string) | undefined;
}

/** Why an edit was refused. */
export type AutomationErrorKind = 'not-found' | 'stale' | 'locked' | 'invalid' | 'unsupported';

/** Why a batch was refused, and which edit refused it. */
export interface AutomationError {
  readonly kind: AutomationErrorKind;
  readonly index: number;
  readonly message: string;
}

/** A comment thread a batch anchored, for the host to store. */
export interface CreatedThread {
  readonly id: string;
  readonly quote: string;
  readonly text: string;
  readonly actor: Actor;
}

/** What an applied batch made: its transaction, and the comment threads it anchored. */
export interface AutomationApplied {
  readonly tr: Transaction;
  readonly threads: readonly CreatedThread[];
}

/** A batch applied, or why it was refused (TS12). */
export type AutomationResult =
  | { readonly ok: true; readonly value: AutomationApplied }
  | { readonly ok: false; readonly error: AutomationError };

/** Marks the transactions the automation API makes, with their actor. */
export const automationKey = new PluginKey<Actor>('automation');

// The actor a batch records on its transaction.
const isActor = (value: unknown): value is Actor =>
  isFields(value) && isString(value.id) && isString(value.kind);

/** The actor of a transaction the automation API made, or null. */
export function getAutomationActor(tr: Transaction): Actor | null {
  const actor: unknown = tr.getMeta(automationKey);
  return isActor(actor) ? actor : null;
}

interface Refusal {
  readonly kind: AutomationErrorKind;
  readonly message: string;
}

const refuse = (kind: AutomationErrorKind, message: string): Refusal => ({ kind, message });

interface Batch {
  readonly state: EditorState;
  readonly tr: Transaction;
  readonly options: AutomationOptions;
  readonly threads: CreatedThread[];
}

const element = (tr: Transaction, id: string): FoundElement | Refusal =>
  wholeElement(tr.doc, id) ?? refuse('not-found', `No element ${id}`);

const isRefusal = <V extends object>(value: V | Refusal): value is Refusal =>
  'kind' in value && 'message' in value;

// Refuses an edit whose steps, from `fromStep` on, the state's edit lock would refuse: the same
// check the lock makes, so a batch the caller is told applied is never dropped once dispatched.
function lockedSince({ state, tr }: Batch, fromStep: number): Refusal | null {
  const lock = editLockKey.getState(state);
  return lock && touchesLock(tr, lock.isLocked, fromStep)
    ? refuse('locked', 'The position is locked')
    : null;
}

// Refuses a change at a position inside an embed or a script's output: the plugins keeping that
// content would drop the whole batch once dispatched, while the caller was told it applied.
const hostOwnedAt = (tr: Transaction, pos: number): Refusal | null =>
  isHostContentAt(tr.doc, pos) ? refuse('locked', 'The content there is not the writer’s') : null;

// The range an address names in its text block, checked against what the caller read.
function range(batch: Batch, at: EditAddress) {
  const block = element(batch.tr, at.elementId);
  if (isRefusal(block)) return block;
  if (!block.node.isTextblock) return refuse('invalid', `${at.elementId} holds no text`);
  const found = textRange(block, at);
  if (!found) return refuse('invalid', `The range is outside ${at.elementId}`);
  if (at.expect !== undefined && found.text !== at.expect) {
    return refuse('stale', `${at.elementId} no longer reads "${at.expect}" there`);
  }
  return found;
}

// The marks the actor's text carries: who wrote it, when the actor is not a person.
// The session an actor's text records: an agent's own, or the empty session when it names none, so
// what an agent writes always reads as generated; none for a person or the system.
const sessionOf = (actor: Actor): string | null =>
  actor.kind === 'agent' ? (actor.session ?? EMPTY_AI_SESSION) : (actor.session ?? null);

function writtenBy(schema: Schema, actor: Actor) {
  const contributor = schema.marks.contributor;
  if (!contributor || actor.kind === 'human') return [];
  return [contributor.create({ dataAuthor: actor.id, dataAiSession: sessionOf(actor) })];
}

// Whether stored content holds what ties it to a suggestion or a comment thread: a review mark,
// or a block suggested whole. Content an actor gives is its own, so it may say neither.
function holdsReview(nodes: readonly ProseMirrorNode[]): boolean {
  let found = false;
  const visit = (node: ProseMirrorNode) => {
    found ||= node.marks.some(isReviewMark) || Boolean(node.attrs.suggestionSplitKind);
    return !found;
  };
  for (const node of nodes) {
    if (visit(node)) node.descendants(visit);
  }
  return found;
}

// A node and every node inside it attributed to the actor: where its type records who wrote it,
// and in its contributor mark, which says the actor wrote it whoever the content names.
function authored(node: ProseMirrorNode, actor: Actor): ProseMirrorNode {
  const { schema } = node.type;
  const others: readonly Mark[] = node.marks.filter(
    (mark) => mark.type !== schema.marks.contributor,
  );
  const marks = node.isInline
    ? writtenBy(schema, actor).reduce((set, mark) => mark.addToSet(set), others)
    : node.marks;
  if (node.isText) return node.mark(marks);
  const children: ProseMirrorNode[] = [];
  node.content.forEach((child) => children.push(authored(child, actor)));
  const attrs =
    'dataAuthor' in node.attrs
      ? { ...node.attrs, dataAuthor: actor.id, dataAiSession: sessionOf(actor) }
      : node.attrs;
  return node.type.create(attrs, children, marks);
}

// Stored blocks as the actor's: each, and each node inside it, attributed to it; refused when
// they carry a suggestion or a comment's anchor.
function blocks(schema: Schema, content: readonly StoredNode[], actor: Actor) {
  let nodes: ProseMirrorNode[];
  try {
    nodes = readStoredContent(content, schema);
  } catch (error) {
    return refuse('invalid', error instanceof Error ? error.message : 'Unreadable content');
  }
  if (holdsReview(nodes)) {
    return refuse('invalid', 'Content may not carry suggestions or comment anchors');
  }
  return nodes.map((node) => authored(node, actor));
}

type TextEdit = Extract<AutomationEdit, { op: 'insertText' | 'replaceText' | 'deleteText' }>;

// The empty range an insertion goes in: at its offset, or the end of the element's text.
function insertionPoint(tr: Transaction, at: EditAddress): EditAddress {
  if (at.from !== undefined) return { ...at, to: at.from };
  const block = wholeElement(tr.doc, at.elementId);
  const end = block?.node.isTextblock ? textOf(block).text.length : 0;
  return { ...at, from: end, to: end };
}

const isAddressList = (at: EditAddress | readonly EditAddress[]): at is readonly EditAddress[] =>
  Array.isArray(at);

// Anchors a new thread on one range or several, each resolved as an edit's range is, refused
// whole when any range does not resolve.
function applyComment(batch: Batch, edit: Extract<AutomationEdit, { op: 'comment' }>) {
  const { tr, options } = batch;
  const found = [];
  for (const at of isAddressList(edit.at) ? edit.at : [edit.at]) {
    const each = range(batch, at);
    if (isRefusal(each)) return each;
    found.push(each);
  }
  const id = (options.newId ?? createElementId)();
  if (!anchorCommentRanges(tr, { thread: id, ranges: found }, { newId: options.newId })) {
    return refuse('invalid', 'Nothing to comment on');
  }
  const quote = found.map((each) => each.text).join(' ');
  batch.threads.push({ id, quote, text: edit.text, actor: options.actor });
  return null;
}

function applyText(batch: Batch, edit: TextEdit): Refusal | null {
  const { tr, state, options } = batch;
  const found = range(batch, edit.op === 'insertText' ? insertionPoint(tr, edit.at) : edit.at);
  if (isRefusal(found)) return found;
  const owned = hostOwnedAt(tr, found.from);
  if (owned) return owned;
  if (edit.op === 'deleteText' || !edit.text) {
    tr.delete(found.from, found.to);
    return null;
  }
  // The actor's mark takes the place of the contributor mark the text there carries: the mark
  // excludes itself, and a document holding two on one text no longer reads back.
  const marks = writtenBy(state.schema, options.actor).reduce(
    (set, mark) => mark.addToSet(set),
    tr.doc.resolve(found.from).marks(),
  );
  tr.replaceWith(found.from, found.to, state.schema.text(edit.text, marks));
  return null;
}

function insertBlocks(batch: Batch, edit: Extract<AutomationEdit, { op: 'insertBlocks' }>) {
  const anchor = edit.after ?? edit.before;
  if (!anchor) return refuse('invalid', 'Insert before or after an element');
  const found = element(batch.tr, anchor);
  if (isRefusal(found)) return found;
  const pos = edit.after ? found.pos + found.node.nodeSize : found.pos;
  const nodes = blocks(batch.state.schema, edit.content, batch.options.actor);
  if (isRefusal(nodes)) return nodes;
  const owned = hostOwnedAt(batch.tr, pos);
  if (owned) return owned;
  batch.tr.insert(pos, nodes);
  return null;
}

type BlockEdit = Extract<AutomationEdit, { op: 'replaceBlock' | 'deleteBlock' | 'setAttrs' }>;

// The attributes a `setAttrs` edit sets.
type SetAttrs = Extract<AutomationEdit, { op: 'setAttrs' }>['attrs'];

// Why attributes may not be set on an element: one says which element it is, which comments,
// references and later edits find it by, or its type does not define it.
function refusedAttrs(node: ProseMirrorNode, attrs: SetAttrs) {
  const identity = new Set(identityAttributesOf(node.type).map(({ name }) => name));
  const defined = node.type.spec.attrs ?? {};
  const name = Object.keys(attrs).find((each) => identity.has(each) || !(each in defined));
  if (name !== undefined) return refuse('invalid', `${name} cannot be set on an element`);
  return refusedValue(defined, attrs);
}

// Why a value may not be set: its attribute is required, as a figure's width is, and it is left
// out, or the value is not of the kind the attribute takes (DOCE-SCHEMA-3.14).
function refusedValue(defined: Readonly<Record<string, AttributeSpec>>, attrs: SetAttrs) {
  for (const [name, value] of Object.entries(attrs)) {
    const spec = defined[name];
    const required = !Object.hasOwn(spec ?? {}, 'default');
    const problem = value === undefined ? required && 'it is required' : kindProblem(spec, value);
    if (problem) return refuse('invalid', `${name} cannot be set: ${problem}`);
  }
  return null;
}

function changeBlock(batch: Batch, edit: BlockEdit): Refusal | null {
  const { tr } = batch;
  const found = element(tr, edit.elementId);
  if (isRefusal(found)) return found;
  const end = found.pos + found.node.nodeSize;
  // A whole embed may be replaced or deleted, but its attributes are the host's, as its content is.
  const changed = edit.op === 'setAttrs' && isEmbed(found.node) ? found.pos + 1 : found.pos;
  const owned = hostOwnedAt(tr, changed);
  if (owned) return owned;
  if (edit.op === 'setAttrs') {
    const refused = refusedAttrs(found.node, edit.attrs);
    if (refused) return refused;
    tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, ...edit.attrs });
  } else if (edit.op === 'deleteBlock') {
    tr.delete(found.pos, end);
  } else {
    const nodes = blocks(batch.state.schema, edit.content, batch.options.actor);
    if (isRefusal(nodes)) return nodes;
    tr.replaceWith(found.pos, end, nodes);
  }
  return null;
}

function applyEdit(batch: Batch, edit: AutomationEdit): Refusal | null {
  const fromStep = batch.tr.steps.length;
  let refused: Refusal | null;
  if (edit.op === 'comment') refused = applyComment(batch, edit);
  else if ('at' in edit) refused = applyText(batch, edit);
  else if (edit.op === 'insertBlocks') refused = insertBlocks(batch, edit);
  else refused = changeBlock(batch, edit);
  return refused ?? lockedSince(batch, fromStep);
}

/**
 * Makes a batch of edits to a state as one change, by element id: refused whole, naming the first
 * edit that could not be made, when an element is gone, a range no longer holds the text the
 * caller read, a position is locked or a suggestion cannot record the change. Dispatch the
 * transaction on the editor's view; anchored comment threads come back for the host to store.
 */
export function applyEdits(
  state: EditorState,
  edits: readonly AutomationEdit[],
  options: AutomationOptions,
): AutomationResult {
  const batch: Batch = { state, tr: state.tr, options, threads: [] };
  for (const [index, edit] of edits.entries()) {
    const refused = applyEdit(batch, edit);
    if (refused) return { ok: false, error: { ...refused, index } };
  }
  const tr = batch.tr.setMeta(automationKey, options.actor);
  if (options.mode === 'direct')
    return { ok: true, value: { tr: tr.scrollIntoView(), threads: batch.threads } };
  const author = options.actor.id;
  const suggested = suggestTransaction(
    tr,
    state,
    options.newId ? { author, newId: options.newId } : { author },
  );
  if (!suggested) {
    const error: AutomationError = {
      kind: 'unsupported',
      index: 0,
      message: 'A suggestion cannot record this',
    };
    return { ok: false, error };
  }
  const applied = suggested.setMeta(automationKey, options.actor).scrollIntoView();
  return { ok: true, value: { tr: applied, threads: batch.threads } };
}
