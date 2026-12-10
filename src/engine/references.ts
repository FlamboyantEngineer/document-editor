// References: text citing a heading, figure, table, code block or equation of this document, or a
// target a host resolves in another document. Internal references keep their text as the template
// formats it, following their target's number and title after each change, and are marked broken
// when their target is gone, keeping their text. A reference is inserted, edited or removed at the
// selection, and followed to its target.

import type { Attrs, Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  type Transaction,
} from 'prosemirror-state';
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

const referencesKey = new PluginKey('references');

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

// Whether part of a reference's text is a pending suggested insertion or deletion, which rewriting
// it would change: it is brought up to date once that is decided (DOCE-SUGGESTIONS-1.19).
function holdsSuggestedText(doc: ProseMirrorNode, { from, to }: { from: number; to: number }) {
  let held = false;
  doc.nodesBetween(from, to, (node) => {
    held ||= node.marks.some(
      (mark) => mark.type.name === 'insertion' || mark.type.name === 'deletion',
    );
    return !held;
  });
  return held;
}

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
      !holdsSuggestedText(tr.doc, each),
  );
  if (references.length === 0) return false;
  const targets = new Map(listReferenceTargets(tr.doc, template).map((each) => [each.id, each]));
  let changed = false;
  for (const reference of references.reverse()) {
    const target = targets.get(internalTargetId(reference.mark) ?? '');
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

/**
 * Renders every reference again as the template formats it now, out of the undo history, such as
 * after the template changed: an internal one from its target, a citation of another document from
 * what it recorded when cited. False when none changed.
 */
export function refreshReferences(template: TemplateFile): Command {
  return (state, dispatch) => {
    const tr = state.tr;
    const internal = updateReferences(tr, template);
    const references = listReferences(tr.doc).filter(
      (each) => isReferencePlace(tr.doc.resolve(each.from)) && !isScriptOutputAt(tr.doc, each.from),
    );
    if (!renderCitations(tr, { template, references }) && !internal) return false;
    dispatch?.(tr.setMeta(referencesKey, true).setMeta('addToHistory', false));
    return true;
  };
}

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
}

/**
 * Keeps internal references up to date after each local change that may change one
 * (`isReferenceChange`), out of the undo history, and follows one to its target on a click in a
 * read document, or a Ctrl or Cmd click in an edited one.
 */
export function createReferences({
  template,
  reveal = (view, id) => revealElement(view, id),
  isRemote = isRemoteTransaction,
  onBroken,
}: ReferencesOptions): Plugin {
  return new Plugin({
    key: referencesKey,
    appendTransaction(transactions, before, after) {
      const local = transactions.filter((tr) => !isRemote(tr) && !isReferenceUpdate(tr));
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
