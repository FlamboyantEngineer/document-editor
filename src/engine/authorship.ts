// Authorship: who wrote what. A run of text is its contributor's (an agent's text carries the
// contributor mark), else its suggested insertion's writer's, else the writer of the block it is
// in. Shown, each writer's text carries a colour slot no other writer has (`data-author-slot`), the
// slots given as collaborators' are, so a reader tells the writers apart, and text an agent
// generated (its contributor mark names a session) says so (`data-author-source`).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, type EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { colorSlotsSetBy, placePeers, PRESENCE_COLOR_SLOTS } from './presence.js';

/** A writer of the document and how much of its text they wrote. */
export interface DocumentAuthor {
  readonly id: string;
  /** The characters of the text they wrote. */
  readonly characters: number;
  readonly slot: number;
}

const named = (value: unknown) => (typeof value === 'string' && value ? value : null);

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

// The characters each writer wrote inside a node, by writer in the order their text first comes,
// and whether some of its text has no writer, kept by node, so a new document counts again only
// the blocks it changed and the nodes around them.
interface Written {
  readonly characters: ReadonlyMap<string, number>;
  readonly unattributed: boolean;
}
const writtenInside = new WeakMap<ProseMirrorNode, Written>();

function textblockWritten(node: ProseMirrorNode): Written {
  const characters = new Map<string, number>();
  let unattributed = false;
  const block = named(node.attrs.dataAuthor);
  node.forEach((child) => {
    if (!child.isText) return;
    const author = writerOf(child, block);
    if (author) characters.set(author, (characters.get(author) ?? 0) + child.nodeSize);
    else if (child.text) unattributed = true;
  });
  return { characters, unattributed };
}

function writtenIn(node: ProseMirrorNode): Written {
  const kept = writtenInside.get(node);
  if (kept) return kept;
  let written: Written;
  if (node.isTextblock) written = textblockWritten(node);
  else {
    const characters = new Map<string, number>();
    let unattributed = false;
    node.forEach((child) => {
      const inner = writtenIn(child);
      unattributed ||= inner.unattributed;
      for (const [author, count] of inner.characters) {
        characters.set(author, (characters.get(author) ?? 0) + count);
      }
    });
    written = { characters, unattributed };
  }
  writtenInside.set(node, written);
  return written;
}

/**
 * Whether some of the document's text has no writer: no contributor mark, suggestion writer or
 * block writer, as text read in from elsewhere without them.
 */
export function hasUnattributedText(doc: ProseMirrorNode): boolean {
  return writtenIn(doc).unattributed;
}

/**
 * The document's writers, the most text first, each with their colour slot of `slots`. The text
 * each writer wrote is kept for each block, so it is cheap on each state the editor takes.
 */
export function documentAuthors(
  doc: ProseMirrorNode,
  slots: number = PRESENCE_COLOR_SLOTS,
): DocumentAuthor[] {
  const counts = writtenIn(doc).characters;
  return placePeers(
    [...counts.keys()].map((id) => ({ id, name: id })),
    slots,
  )
    .map((peer) => ({ id: peer.id, characters: counts.get(peer.id) ?? 0, slot: peer.slot }))
    .sort((a, b) => b.characters - a.characters || a.id.localeCompare(b.id));
}

interface AuthorshipState {
  readonly shown: boolean;
  readonly slots: number;
  readonly decorations: DecorationSet;
}

export const authorshipKey = new PluginKey<AuthorshipState>('authorship');

function decorate(doc: ProseMirrorNode, shown: boolean, count: number): DecorationSet {
  if (!shown) return DecorationSet.empty;
  const slots = new Map(documentAuthors(doc, count).map((author) => [author.id, author.slot]));
  return DecorationSet.create(
    doc,
    authoredRuns(doc).map((run) =>
      Decoration.inline(run.from, run.to, {
        'data-author': run.author,
        'data-author-slot': String(slots.get(run.author) ?? 0),
        ...(run.generated ? { 'data-author-source': 'generated' } : {}),
      }),
    ),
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
        const shown = (tr.getMeta(authorshipKey) as boolean | undefined) ?? value.shown;
        const slots = colorSlotsSetBy(tr) ?? value.slots;
        const same = shown === value.shown && slots === value.slots;
        if (same && !(shown && tr.docChanged)) return value;
        return { shown, slots, decorations: decorate(tr.doc, shown, slots) };
      },
    },
    props: { decorations: (state) => authorshipKey.getState(state)?.decorations ?? null },
  });
}
