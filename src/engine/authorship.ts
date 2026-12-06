// Authorship: who wrote what. A run of text is its contributor's (an agent's text carries the
// contributor mark), else its suggested insertion's writer's, else the writer of the block it is
// in. Shown, each writer's text carries a colour slot no other writer has (`data-author-slot`), the
// slots given as collaborators' are, so a reader tells the writers apart, and text an agent
// generated (its contributor mark names a session) says so (`data-author-source`).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, type EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, type DecorationAttrs, DecorationSet } from 'prosemirror-view';
import { isBoolean, isString } from '../utils/value-guards.js';
import { changedChildren, previousVersion } from './child-sums.js';
import { colorSlotsSetBy, placePeers, PRESENCE_COLOR_SLOTS } from './presence.js';

/** A writer of the document and how much of its text they wrote. */
export interface DocumentAuthor {
  readonly id: string;
  /** The characters of the text they wrote. */
  readonly characters: number;
  readonly slot: number;
}

const named = <V>(value: V): string | null => (isString(value) && value ? value : null);

// Who wrote a text node: its contributor, its suggested insertion's writer, or its block's writer.
function writerOf(node: ProseMirrorNode, block: string | null): string | null {
  const mark = (name: string) => node.marks.find((each) => each.type.name === name);
  return (
    named(mark('contributor')?.attrs.dataAuthor) ??
    named(mark('insertion')?.attrs.dataAuthor) ??
    block
  );
}

// Whether an agent generated a text node: its contributor mark names the agent's session.
const isGenerated = (node: ProseMirrorNode) =>
  node.marks.some((mark) => mark.type.name === 'contributor' && named(mark.attrs.dataAiSession));

// Each run of text a writer wrote, with its range, writer and whether an agent generated it.
function authoredRuns(doc: ProseMirrorNode) {
  const runs: { from: number; to: number; author: string; generated: boolean }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    const block = named(node.attrs.dataAuthor);
    node.forEach((child, offset) => {
      const author = child.isText ? writerOf(child, block) : null;
      if (!author) return;
      const from = pos + 1 + offset;
      runs.push({ from, to: from + child.nodeSize, author, generated: isGenerated(child) });
    });
    return false;
  });
  return runs;
}

// The characters each writer wrote inside a node, and how many of its runs of text have no writer,
// kept by node. A new version of a node is counted from its version before: only the children it
// changed are read, and the rest keep their counts, so a letter typed reads one block.
interface Written {
  readonly characters: ReadonlyMap<string, number>;
  readonly unattributed: number;
}
const writtenInside = new WeakMap<ProseMirrorNode, Written>();

function textblockWritten(node: ProseMirrorNode): Written {
  const characters = new Map<string, number>();
  let unattributed = 0;
  const block = named(node.attrs.dataAuthor);
  node.forEach((child) => {
    if (!child.isText) return;
    const author = writerOf(child, block);
    if (author) characters.set(author, (characters.get(author) ?? 0) + child.nodeSize);
    else if (child.text) unattributed += 1;
  });
  return { characters, unattributed };
}

// Adds a child's counts to a node's, or takes them away (`sign` -1).
function addWritten(
  total: { characters: Map<string, number>; unattributed: number },
  inner: Written,
  sign: 1 | -1,
) {
  total.unattributed += sign * inner.unattributed;
  for (const [author, count] of inner.characters) {
    const sum = (total.characters.get(author) ?? 0) + sign * count;
    if (sum > 0) total.characters.set(author, sum);
    else total.characters.delete(author);
  }
}

// A node's counts: its version before's, less its changed children's then, plus theirs now.
function containerWritten(node: ProseMirrorNode, previous: ProseMirrorNode | null): Written {
  // Only a version of the same kind of node holds its children as this one does.
  const same = previous && previous !== node && previous.type === node.type;
  const before = same ? writtenInside.get(previous) : undefined;
  const now = node.content.content;
  if (!before || !previous) {
    const total = { characters: new Map<string, number>(), unattributed: 0 };
    for (const child of now) addWritten(total, writtenIn(child, null), 1);
    return total;
  }
  const { start, end, endBefore } = changedChildren(node, previous);
  const then = previous.content.content;
  const total = { characters: new Map(before.characters), unattributed: before.unattributed };
  const replaced = end - start === 1 && endBefore - start === 1 ? (then[start] ?? null) : null;
  for (let index = start; index < endBefore; index += 1) {
    const child = then[index];
    if (child) addWritten(total, writtenIn(child, null), -1);
  }
  for (let index = start; index < end; index += 1) {
    const child = now[index];
    if (child) addWritten(total, writtenIn(child, replaced), 1);
  }
  return total;
}

function writtenIn(node: ProseMirrorNode, previous: ProseMirrorNode | null): Written {
  const kept = writtenInside.get(node);
  if (kept) return kept;
  const written = node.isTextblock ? textblockWritten(node) : containerWritten(node, previous);
  writtenInside.set(node, written);
  return written;
}

// The documents counted lately, each compared with the one most like it.
const recentDocuments: ProseMirrorNode[] = [];

const writtenInDocument = (doc: ProseMirrorNode): Written =>
  writtenInside.get(doc) ?? writtenIn(doc, previousVersion(recentDocuments, doc));

/**
 * Whether some of the document's text has no writer: no contributor mark, suggestion writer or
 * block writer, as text read in from elsewhere without them.
 */
export function hasUnattributedText(doc: ProseMirrorNode): boolean {
  return writtenInDocument(doc).unattributed > 0;
}

/**
 * The document's writers, the most text first, each with their colour slot of `slots`. The text
 * each writer wrote is kept for each block, and a new document reads again only the blocks it
 * changed, so it is cheap on each state the editor takes.
 */
export function listDocumentAuthors(
  doc: ProseMirrorNode,
  slots: number = PRESENCE_COLOR_SLOTS,
): DocumentAuthor[] {
  const counts = writtenInDocument(doc).characters;
  return placePeers(
    [...counts.keys()].map((id) => ({ id, name: id })),
    slots,
  )
    .map((peer) => ({ id: peer.id, characters: counts.get(peer.id) ?? 0, slot: peer.slot }))
    .sort((a, b) => b.characters - a.characters || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

interface AuthorshipState {
  readonly shown: boolean;
  readonly slots: number;
  readonly decorations: DecorationSet;
}

export const authorshipKey = new PluginKey<AuthorshipState>('authorship');

function decorate(doc: ProseMirrorNode, shown: boolean, count: number): DecorationSet {
  if (!shown) return DecorationSet.empty;
  const slots = new Map(listDocumentAuthors(doc, count).map((author) => [author.id, author.slot]));
  return DecorationSet.create(
    doc,
    authoredRuns(doc).map((run) => {
      const attrs: DecorationAttrs = {
        'data-author': run.author,
        'data-author-slot': String(slots.get(run.author) ?? 0),
      };
      if (run.generated) attrs['data-author-source'] = 'generated';
      return Decoration.inline(run.from, run.to, attrs);
    }),
  );
}

/** Whether authorship shows. */
export const isAuthorshipShown = (state: EditorState): boolean =>
  authorshipKey.getState(state)?.shown ?? false;

/** Shows who wrote what, or hides it. */
export function showAuthorship(shown: boolean): Command {
  return (state, dispatch) => {
    if (!authorshipKey.getState(state) || isAuthorshipShown(state) === shown) return false;
    dispatch?.(state.tr.setMeta(authorshipKey, shown).setMeta('addToHistory', false));
    return true;
  };
}

/** Marks each writer's text with their colour slot while authorship shows. */
export function createAuthorship(): Plugin<AuthorshipState> {
  return new Plugin<AuthorshipState>({
    key: authorshipKey,
    state: {
      init: () => ({ shown: false, slots: PRESENCE_COLOR_SLOTS, decorations: DecorationSet.empty }),
      apply(tr, value) {
        const meta: unknown = tr.getMeta(authorshipKey);
        const shown = isBoolean(meta) ? meta : value.shown;
        const slots = colorSlotsSetBy(tr) ?? value.slots;
        const same = shown === value.shown && slots === value.slots;
        if (same && !(shown && tr.docChanged)) return value;
        return { shown, slots, decorations: decorate(tr.doc, shown, slots) };
      },
    },
    props: { decorations: (state) => authorshipKey.getState(state)?.decorations ?? null },
  });
}
