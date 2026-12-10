// References: text citing a heading, figure, table, code block or equation of this document, or a
// target a host resolves in another document. Internal references keep their text as the template
// formats it, following their target's number and title after each change, and are marked broken
// when their target is gone, keeping their text. A reference is inserted, edited or removed at the
// selection, and followed to its target.

import type { Attrs, Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { internalTargetId, type ReferenceAt, referencesIn } from '../model/citation-identifiers.js';
import type { ReferenceBaseline, TemplateFile } from '../model/index.js';
import { isScriptOutputAt } from './host-content.js';
import { inlineCommandSelection, inlineCommandTransaction } from './inline-command-selection.js';
import { followsLink } from './link-follow.js';
import { isReferencePlace, repairMovedReferences } from './reference-places.js';
import {
  formatInternalReference,
  internalBaseline,
  listReferenceTargets,
  type ReferenceTarget,
} from './reference-targets.js';
import { renderCitations, renderPastedCitations, rewriteReference } from './reference-text.js';
import { isReferenceChange } from './reference-updates.js';
import { revealElement } from './reveal.js';
import { decideSuggestions } from './suggestion-decisions.js';
import { suggestionsKey } from './suggestions.js';
import { isRemoteTransaction } from './transaction-kind.js';

export type { ReferenceAt } from '../model/citation-identifiers.js';
export { internalTargetId } from '../model/citation-identifiers.js';
export { getReferenceBaseline } from '../model/reference-format.js';
export type { ReferenceTarget } from './reference-targets.js';
export { formatInternalReference, listReferenceTargets } from './reference-targets.js';

/** Every reference of a document, in reading order. */
export function listReferences(doc: ProseMirrorNode): ReferenceAt[] {
  const found: ReferenceAt[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    found.push(...referencesIn(node, pos + 1));
    return false;
  });
  return found;
}

/** The reference holding the selection, or the caret at its edge, or null. */
export function findReferenceAt(state: EditorState): ReferenceAt | null {
  const { $from, from, to } = inlineCommandSelection(state.selection);
  if (!$from.parent.isTextblock) return null;
  return (
    referencesIn($from.parent, $from.start()).find(
      (reference) => reference.from <= from && to <= reference.to,
    ) ?? null
  );
}

/**
 * Whether a reference may be inserted or changed at the selection, as the toolbar, Mod-K and the
 * dialog ask: a reference already holding it is changed wherever it is, and a new one goes in body
 * text that takes marks (`isReferencePlace`), not in a heading, a header cell, code or a page
 * header or footer.
 */
export function canInsertReference(state: EditorState): boolean {
  const type = state.schema.marks.reference;
  const { $from, $to } = inlineCommandSelection(state.selection);
  if (!type || !$from.sameParent($to)) return false;
  if (findReferenceAt(state)) return true;
  return isReferencePlace($from) && $from.parent.type.allowsMarkType(type);
}

/** The citation attributes a host's own reference type may record beside its baseline. */
export interface CitationAttrs {
  /** A target inside the cited document the baseline does not name, such as a clause. */
  readonly subTarget?: string | null | undefined;
  /** The exact revision of a catalogue entry cited, and the label it had then. */
  readonly libraryRevisionId?: string | null | undefined;
  readonly libraryLabel?: string | null | undefined;
  /** The cited document as a list of references prints it. */
  readonly docPublisher?: string | null | undefined;
  readonly docAuthors?: string | null | undefined;
  readonly docPages?: string | null | undefined;
}

/** What a reference cites: a target of this document, or a citation a host resolved. */
export type ReferenceSource =
  | { readonly kind: 'internal'; readonly target: ReferenceTarget; readonly text: string }
  | {
      readonly kind: 'external';
      /** The reference type, such as `external-document`. */
      readonly refType: string;
      readonly baseline: ReferenceBaseline;
      readonly text: string;
      readonly includeRevision?: boolean | undefined;
      /** What a host's own reference type records beside the baseline. */
      readonly attrs?: CitationAttrs | undefined;
    };

function referenceAttrs(source: ReferenceSource): Attrs {
  if (source.kind === 'internal') {
    return {
      refType: `internal-${source.target.kind}`,
      targetId: source.target.id,
      referenceBaseline: JSON.stringify(internalBaseline(source.target)),
      broken: false,
    };
  }
  const { baseline } = source;
  return {
    refType: source.refType,
    targetId: baseline.target?.id ?? baseline.documentId,
    referenceBaseline: JSON.stringify(baseline),
    includeRevision: source.includeRevision ?? false,
    broken: false,
    docNumber: baseline.numbering || null,
    docTitle: baseline.title || null,
    docRevision: baseline.revisionLabel || null,
    ...source.attrs,
  };
}

/**
 * Inserts a reference at the selection, in place of the selected text, or changes the reference
 * holding the selection, wherever it is. A new reference is refused where a reference may not go
 * (`canInsertReference`).
 */
export function insertReference(source: ReferenceSource): Command {
  return (state, dispatch) => {
    const type = state.schema.marks.reference;
    const current = findReferenceAt(state);
    if (!type || !source.text || !canInsertReference(state)) return false;
    if (dispatch) {
      const selection = inlineCommandSelection(state.selection);
      const { from, to } = current ?? selection;
      const marks = state.doc
        .resolve(from)
        .marks()
        .filter((mark) => mark.type !== type);
      const mark = type.create(referenceAttrs(source));
      const tr = inlineCommandTransaction(state, selection).replaceWith(
        from,
        to,
        state.schema.text(source.text, [...marks, mark]),
      );
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}

/** Removes the reference holding the selection, keeping its text. */
export const removeReference: Command = (state, dispatch) => {
  const reference = findReferenceAt(state);
  const type = state.schema.marks.reference;
  if (!reference || !type) return false;
  dispatch?.(state.tr.removeMark(reference.from, reference.to, type));
  return true;
};

const referencesKey = new PluginKey<ReferencesLeft | null>('references');

/** Whether a transaction updates the internal references' text, rather than the writer's. */
const isReferenceUpdate = (tr: Transaction): boolean => tr.getMeta(referencesKey) === true;

// The mark an internal reference carries once up to date: broken without a target, else recording
// the target as it reads now.
function currentMark(reference: ReferenceAt, target: ReferenceTarget | undefined): Mark {
  const { attrs } = reference.mark;
  const referenceBaseline = target
    ? JSON.stringify(internalBaseline(target))
    : (attrs.referenceBaseline as unknown);
  return reference.mark.type.create({ ...attrs, broken: !target, referenceBaseline });
}

// A document as it reads with every pending suggestion rejected: what a reference cites until a
// writer who may decide decides them, so no suggestion changes a reference (DOCE-REFERENCES-1.3).
function asRejected(doc: ProseMirrorNode): ProseMirrorNode {
  const tr = EditorState.create({ doc }).tr;
  return decideSuggestions(tr, 'reject') ? tr.doc : doc;
}

// Whether a reference's text carries a pending suggestion, which rewriting it would change: an
// insertion, deletion or format change over part of it, or a split of its paragraph, either side of
// which holds its block's mark. It is left as it reads and brought up to date once the suggestion is
// decided (DOCE-SUGGESTIONS-1.19, DOCE-REFERENCES-1.3).
function holdsSuggestion(doc: ProseMirrorNode, { from, to }: { from: number; to: number }) {
  const $from = doc.resolve(from);
  const after = $from.depth > 0 ? doc.resolve($from.after()).nodeAfter : null;
  if (from === $from.start() && suggestedApart($from.parent)) return true;
  if (to === $from.end() && after && suggestedApart(after)) return true;
  let held = false;
  doc.nodesBetween(from, to, (node) => {
    held ||= node.marks.some((mark) => SUGGESTION_MARKS.has(mark.type.name));
    return !held;
  });
  return held;
}

// Whether a block is a pending split or insertion: rejecting it joins it to the block before.
const suggestedApart = (block: ProseMirrorNode): boolean =>
  Boolean(block.attrs.suggestionBreak ?? block.attrs.suggestionSplitKind);

const SUGGESTION_MARKS: ReadonlySet<string> = new Set(['insertion', 'deletion', 'format_change']);

/**
 * Brings each internal reference in body text up to date in a transaction: its text as its target
 * reads now, recording the target's number and title, or marked broken, its text kept, when the
 * target is gone. A reference where none may go (`isReferencePlace`), as in a heading, is left as
 * it reads, so a heading that cites itself never grows, and so is one in a script block's output,
 * which only its script changes, and one part of whose text is a pending suggestion. Returns
 * whether any changed.
 */
export function updateReferences(
  tr: Transaction,
  template: TemplateFile,
  broken?: string[],
): boolean {
  const references = listReferences(tr.doc).filter(
    (each) =>
      internalTargetId(each.mark) &&
      isReferencePlace(tr.doc.resolve(each.from)) &&
      !isScriptOutputAt(tr.doc, each.from) &&
      !holdsSuggestion(tr.doc, each),
  );
  if (references.length === 0) return false;
  const targetsIn = (doc: ProseMirrorNode) =>
    new Map(listReferenceTargets(doc, template).map((each) => [each.id, each]));
  const now = targetsIn(tr.doc);
  const rejected = asRejected(tr.doc);
  const targets = rejected === tr.doc ? now : targetsIn(rejected);
  let changed = false;
  for (const reference of references.reverse()) {
    const id = internalTargetId(reference.mark) ?? '';
    const target = targets.get(id);
    // A target only a pending suggestion holds is cited as it reads until that is decided.
    if (!target && now.has(id)) continue;
    const current = tr.doc.textBetween(reference.from, reference.to);
    const text = target ? formatInternalReference(target, template) : current;
    const mark = currentMark(reference, target);
    if (mark.eq(reference.mark) && text === current) continue;
    if (mark.attrs.broken && !reference.mark.attrs.broken)
      broken?.push(String(mark.attrs.targetId));
    rewriteReference(tr, { from: reference.from, to: reference.to, text, mark });
    changed = true;
  }
  return changed;
}

// The references a change may bring up to date: not where none may go, nor in a script's output.
const updatable = (doc: ProseMirrorNode) =>
  listReferences(doc).filter(
    (each) => isReferencePlace(doc.resolve(each.from)) && !isScriptOutputAt(doc, each.from),
  );

/**
 * Renders every reference again as the template formats it now, out of the undo history, such as
 * after the template changed: an internal one from its target, a citation of another document from
 * what it recorded when cited. One whose text holds a pending suggestion is left as it reads, and
 * the change records how many were (`getReferencesLeft`). False when none changed and none was
 * left.
 */
export function refreshReferences(template: TemplateFile): Command {
  return (state, dispatch) => {
    const tr = state.tr;
    const internal = updateReferences(tr, template);
    const all = updatable(tr.doc);
    const references = all.filter((each) => !holdsSuggestion(tr.doc, each));
    const left = all.length - references.length;
    if (!renderCitations(tr, { template, references }) && !internal && !left) return false;
    if (left) tr.setMeta(leftKey, { count: left } satisfies ReferencesLeft);
    dispatch?.(tr.setMeta(referencesKey, true).setMeta('addToHistory', false));
    return true;
  };
}

/** How many references the last update left as they read, until the document changes. */
export interface ReferencesLeft {
  readonly count: number;
}

const leftKey = new PluginKey<ReferencesLeft | null>('references-left');

const isReferencesLeft = (value: unknown): value is ReferencesLeft =>
  typeof value === 'object' &&
  value !== null &&
  'count' in value &&
  typeof value.count === 'number';

/**
 * How many references Tools > Update references left as they read because their text holds a
 * pending suggestion (DOCE-REFERENCES-1.3), or null once the document changed since.
 */
export const getReferencesLeft = (state: EditorState): ReferencesLeft | null =>
  referencesKey.getState(state) ?? null;

/** How the references plugin reads the template. */
export interface ReferencesOptions {
  readonly template: () => TemplateFile;
  /** Takes the reader to an element by its id; `revealElement` by default. */
  readonly reveal?: ((view: EditorView, id: string) => void) | undefined;
  /**
   * Whether a change came from elsewhere, which already carries its references' updates;
   * `isRemoteTransaction` by default.
   */
  readonly isRemote?: ((tr: Transaction) => boolean) | undefined;
  /** Told of the targets whose references a change marked broken, so the host can tell the writer. */
  readonly onBroken?: ((targetIds: readonly string[]) => void) | undefined;
  /**
   * Whether the references follow the writer's changes; always by default. A host passes whether
   * its writer edits directly: a writer who may only suggest may not rewrite a reference, nor bring
   * one that went out of date elsewhere up to date (DOCE-COLLAB-7.2).
   */
  readonly enabled?: (() => boolean) | undefined;
}

/**
 * Keeps internal references up to date after each local change that may change one
 * (`isReferenceChange`), out of the undo history, while `enabled`, and follows one to its target on a click in a
 * read document, or a Ctrl or Cmd click in an edited one.
 */
export function createReferences({
  template,
  reveal = (view, id) => revealElement(view, id),
  isRemote = isRemoteTransaction,
  onBroken,
  enabled = () => true,
}: ReferencesOptions): Plugin {
  return new Plugin<ReferencesLeft | null>({
    key: referencesKey,
    state: {
      init: () => null,
      apply(tr, current) {
        const left: unknown = tr.getMeta(leftKey);
        if (isReferencesLeft(left)) return left;
        return tr.docChanged ? null : current;
      },
    },
    appendTransaction(transactions, before, after) {
      if (!enabled()) return null;
      // A suggestion changes no reference: its writer may not, and the references follow once a
      // writer who may decide decides it, reading their targets as they are with it rejected.
      const local = transactions.filter(
        (tr) => !isRemote(tr) && !isReferenceUpdate(tr) && tr.getMeta(suggestionsKey) !== 'suggest',
      );
      if (!local.some(isReferenceChange)) return null;
      const tr = after.tr;
      const moved = repairMovedReferences(tr, { before, transactions: local });
      const pasted = renderPastedCitations(tr, { template: template(), transactions });
      const broken: string[] = [];
      if (!updateReferences(tr, template(), broken) && !pasted && !moved) return null;
      if (broken.length && onBroken) onBroken([...new Set(broken)]);
      return tr.setMeta(referencesKey, true).setMeta('addToHistory', false);
    },
    props: {
      handleClick(view, pos, event) {
        if (!followsLink(view, event)) return false;
        const $pos = view.state.doc.resolve(pos);
        const mark = [...$pos.marks(), ...($pos.nodeAfter?.marks ?? [])].find(
          (each) => each.type.name === 'reference',
        );
        const id = mark ? internalTargetId(mark) : null;
        if (!id) return false;
        reveal(view, id);
        return true;
      },
    },
  });
}
