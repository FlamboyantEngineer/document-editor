// Collecting a suggestion's parts: what each part inserts, deletes, formats and adds, joined into
// the suggestion they belong to.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { SuggestedFormat } from './format-change-marks.js';
import type { BreakChange } from './suggested-breaks.js';
import type { Piece, PieceObject } from './suggestion-pieces.js';

/** A suggestion while its parts are read. */
export interface Collecting {
  id: string | null;
  firstThreadId: string | null;
  author: string | null;
  thread: string | null;
  from: number;
  to: number;
  inserted: string;
  deleted: string;
  formatted: boolean;
  formats: SuggestedFormat[];
  objects: PieceObject[];
  breaks: BreakChange[];
  keys: Set<string>;
  /** The inserted and deleted text without the line breaks between blocks. */
  unbroken: { inserted: string; deleted: string };
  /** Where the last inserted and the last deleted text end. */
  insertedEnd: number;
  deletedEnd: number;
}

// Adds what a format change does to a type, once: the same change on several runs is one.
function addFormat(formats: SuggestedFormat[], format: SuggestedFormat) {
  if (!formats.some((each) => each.type === format.type && each.change === format.change))
    formats.push(format);
}

// The separator before a part's text: a line break when the text before it is in another block.
function separator(doc: ProseMirrorNode, [before, end]: [string, number], from: number): string {
  if (!before || end === from) return '';
  return doc.resolve(end).sameParent(doc.resolve(from)) ? '' : '\n';
}

// Adds a part's text to its suggestion's, a line break between the text of different blocks.
function addText(entry: Collecting, piece: Piece, doc: ProseMirrorNode) {
  if (piece.inserted) {
    entry.inserted +=
      separator(doc, [entry.inserted, entry.insertedEnd], piece.from) + piece.inserted;
    entry.insertedEnd = piece.to;
    entry.unbroken.inserted += piece.inserted;
  }
  if (piece.deleted) {
    entry.deleted += separator(doc, [entry.deleted, entry.deletedEnd], piece.from) + piece.deleted;
    entry.deletedEnd = piece.to;
    entry.unbroken.deleted += piece.deleted;
  }
}

/** A suggestion with nothing collected yet, starting at a part's range. */
export function startCollecting(piece: Piece): Collecting {
  return {
    id: null,
    firstThreadId: null,
    author: null,
    thread: null,
    from: piece.from,
    to: piece.to,
    inserted: '',
    deleted: '',
    formatted: false,
    formats: [],
    objects: [],
    breaks: [],
    keys: new Set<string>(),
    unbroken: { inserted: '', deleted: '' },
    insertedEnd: -1,
    deletedEnd: -1,
  };
}

/** Adds a part to its suggestion: the first id, thread and writer, the range, text and changes. */
export function collectPiece(entry: Collecting, piece: Piece, doc: ProseMirrorNode) {
  entry.id ??= piece.dataId;
  entry.firstThreadId ??= piece.thread;
  entry.author ??= piece.author;
  entry.thread ??= piece.thread;
  entry.from = Math.min(entry.from, piece.from);
  entry.to = Math.max(entry.to, piece.to);
  addText(entry, piece, doc);
  entry.formatted ||= Boolean(piece.formatted);
  for (const format of piece.formats ?? []) addFormat(entry.formats, format);
  if (piece.objects) entry.objects.push(...piece.objects);
  if (piece.break) entry.breaks.push(piece.break);
}
