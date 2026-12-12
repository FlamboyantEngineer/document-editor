// Writers in a guarded room, in one process: each runs the engine's editing plugins and makes its
// changes as the editor's dispatch body makes them (`writerChange`), and the room admits each
// update only once the room change guard passes it on a shadow, as a guarded room server does.
// A refused writer is cut off: nothing more of theirs reaches the room.

import { applyUpdate, Doc, encodeStateAsUpdate } from '@y/y';
import type { Node } from 'prosemirror-model';
import {
  type Command,
  EditorState,
  type Plugin,
  TextSelection,
  type Transaction,
} from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { encodeRoomDocument } from '../src/collab/convert.js';
import { CONTENT_TYPE, readContent, writeContent } from '../src/collab/delta.js';
import type { GuardPermissions } from '../src/collab/guard-comments.js';
import { planOf } from '../src/collab/placement-plan.js';
import { replayChange } from '../src/collab/replay.js';
import { createRoomChangeGuard, openGuardWith } from '../src/collab/room-change-guard.js';
import { createRoomSync } from '../src/collab/sync.js';
import { createRoomUndo } from '../src/collab/undo.js';
import { layoutOwnPlugins } from '../src/components/document-editor/layout-own-plugins.js';
import { keysOf } from '../src/components/keys-of.js';
import { documentSectionsKey } from '../src/engine/document-sections.js';
import { withElementIds } from '../src/engine/element-ids.js';
import {
  createDocumentEditing,
  createDocumentKeys,
  redoCommand,
  undoCommand,
} from '../src/engine/index.js';
import { createReferences } from '../src/engine/references.js';
import { getSuggestionRefusal } from '../src/engine/suggestion-refusal.js';
import { isRemoteTransaction } from '../src/engine/transaction-kind.js';
import { writerChange } from '../src/engine/writer-change.js';
import {
  type DocumentFile,
  readDocumentFile,
  type StoredNode,
  type TemplateFile,
} from '../src/model/index.js';
import { headlessView } from './collab-fixtures.js';
import { documentSchema } from './document-markup.js';
import { expectPresent } from './narrowing.js';

/** A writer's rights in the room, and whether their editor suggests. */
export interface WriterRights extends GuardPermissions {
  readonly suggesting?: boolean;
}

/** How a guarded room is set up for a test. */
export interface GuardedRoomOptions {
  /** Checks every change with a reference guard too, which reads the whole document. */
  readonly reference?: boolean;
  /**
   * The document's resolved template. Given, each writer's editor is built as the document editor
   * builds it: the editing under the template, the layout's own plugins for that writer
   * (`layoutOwnPlugins`, suggesting as the writer does) and the references' upkeep a host installs
   * (`createReferences`), and each editor sends its mount step (the sections meta) first.
   */
  readonly template?: TemplateFile;
  /**
   * Whether `guardedWritersOn` seeds the room with the template's page headers and footers, as a
   * room server does (`pageTemplate`); true by default when a template is given.
   */
  readonly seedRegions?: boolean;
}

// The plugins a writer's editor adds to the engine's own under the template, as the editor does,
// and the references' upkeep, as a host adds it: following the writer's changes while they edit
// directly.
function editorPlugins(template: TemplateFile, rights: WriterRights): Plugin[] {
  // A writer who may only comment reads the document, as a host shows it to them.
  const isEditable = rights.edit || rights.suggest;
  const source = {
    template,
    compare: null,
    isEditable,
    isSuggesting: rights.suggesting,
    shared: true,
  };
  const direct = rights.edit && rights.suggesting !== true;
  return [
    ...layoutOwnPlugins({ current: source }),
    createReferences({ template: () => template, enabled: () => direct }),
  ];
}

/** One writer's editor in the room. */
export interface GuardedWriter {
  readonly state: EditorState;
  /** Makes a local change as the editor's dispatch body makes it. */
  dispatch: (tr: Transaction) => void;
  /** Makes a local change as it is, as a writer's own client could send it. */
  raw(tr: Transaction): void;
  /** Puts the caret, or a selection, at document positions. */
  select(from: number, to?: number): void;
  /** Types text over the selection, taking the marks there as typing does. */
  type(text: string): void;
  /** Types text a letter at a time as the editor's typing rules take it, as `# ` makes a heading. */
  typeWithRules(text: string): void;
  /** Runs one of the document's editing keys, such as Enter or Backspace. */
  key(name: string): void;
  /** Runs a command as the writer. */
  run(command: Command): void;
  /** Takes back the writer's own last change in the room, as the editor's undo key does. */
  undo(): boolean;
  /** Puts back the change the writer's last undo took back, as the editor's redo key does. */
  redo(): boolean;
  /** Why the editor refused the writer's last change, if it did. */
  refusal(): string | null;
  /** The writer's editor as a menu sees it: editable, committing through the dispatch body. */
  view(): EditorView;
}

/** Where a text occurs in a document, the first time or the `nth` from 0, or -1. */
export function textAt(doc: Node, value: string, nth = 0): number {
  let found = -1;
  let seen = 0;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value)) {
      if (seen === nth) found = pos + node.text.indexOf(value);
      seen += 1;
    }
    return found < 0;
  });
  return found;
}

function guardedRelay(
  seed: Doc,
  rights: Readonly<Record<string, GuardPermissions>>,
  reference: boolean,
) {
  const room = new Doc();
  applyUpdate(room, encodeStateAsUpdate(seed));
  const copy = () => {
    const shadow = new Doc();
    applyUpdate(shadow, encodeStateAsUpdate(room));
    return shadow;
  };
  const guardOptions = {
    schema: documentSchema,
    permissions: (actor: { readonly id: string }) =>
      rights[actor.id] ?? { edit: false, suggest: false, comment: false, decide: false },
  };
  const open = (shadow: Doc) => createRoomChangeGuard(shadow, guardOptions);
  // The reference guard reads the whole document for every change, as the guard did before it
  // read only the blocks a change touched (DOCE-COLLAB-7.2): its answers are the ones to match.
  const openReference = (shadow: Doc) =>
    openGuardWith(shadow, guardOptions, { replay: replayChange, reading: 'whole' });
  let shadow = copy();
  let guard = open(shadow);
  let referenceShadow = reference ? copy() : null;
  let referenceGuard = referenceShadow && openReference(referenceShadow);
  const refused: string[] = [];
  const conflicted: string[] = [];
  const disagreements: string[] = [];
  const checkOn = (on: Doc, checking: typeof guard, name: string, update: Uint8Array) => {
    const transaction = on.transact((tr) => {
      applyUpdate(on, update);
      return tr;
    });
    return checking.check({ actor: { id: name }, capabilities: new Set(), transaction });
  };
  const peers: { name: string; doc: Doc; outbox: Uint8Array[]; cut: boolean }[] = [];
  const admit = (peer: (typeof peers)[number], update: Uint8Array) => {
    if (peer.cut) return;
    const answer = checkOn(shadow, guard, peer.name, update);
    if (referenceShadow && referenceGuard) {
      const expected = checkOn(referenceShadow, referenceGuard, peer.name, update);
      if (expected !== answer)
        disagreements.push(`${peer.name}: ${String(answer)}, whole ${String(expected)}`);
    }
    // The kept reading, replayed with the placements the guard keeps, matches a fresh read: checked
    // with the reference guard, and in a room that holds moves (DOCE-COLLAB-4.9), after every change.
    const checked = referenceShadow !== null || planOf(shadow.get(CONTENT_TYPE)) !== null;
    if (answer === true && checked && !guard.verify())
      disagreements.push(`${peer.name}: kept reading`);
    if (answer === true) {
      applyUpdate(room, update, peer);
      for (const other of peers) if (other !== peer) applyUpdate(other.doc, update, 'network');
      return;
    }
    // A conflict keeps the writer connected; their editor reloads from the room (DOCE-COLLAB-7.4).
    if (answer === 'conflict') conflicted.push(peer.name);
    else {
      refused.push(peer.name);
      peer.cut = true;
    }
    guard.destroy();
    shadow.destroy();
    shadow = copy();
    guard = open(shadow);
    if (referenceShadow && referenceGuard) {
      referenceGuard.destroy();
      referenceShadow.destroy();
      referenceShadow = copy();
      referenceGuard = openReference(referenceShadow);
    }
  };
  return {
    room,
    refused,
    conflicted,
    disagreements,
    join(name: string, clientID: number) {
      const doc = new Doc();
      doc.clientID = clientID;
      applyUpdate(doc, encodeStateAsUpdate(room), 'network');
      const peer = { name, doc, outbox: [] as Uint8Array[], cut: false };
      doc.on('update', (update, origin) => {
        if (origin !== 'network') peer.outbox.push(update);
      });
      peers.push(peer);
      return doc;
    },
    send() {
      for (const peer of peers) for (const update of peer.outbox.splice(0)) admit(peer, update);
    },
  };
}

function writerOf(
  start: Node,
  doc: Doc,
  name: string,
  rights: WriterRights,
  template?: TemplateFile,
) {
  const scheduled: (() => void)[] = [];
  let state = EditorState.create({
    doc: start,
    plugins: [
      ...createDocumentEditing(documentSchema, {
        author: () => name,
        history: false,
        isRemote: isRemoteTransaction,
        template: template ? () => template : undefined,
      }),
      createRoomSync({
        doc,
        isRemoteOrigin: (origin) => origin === 'network',
        schedule: (run) => scheduled.push(run),
      }),
      createRoomUndo({ captureTimeout: 0 }),
      ...(template ? editorPlugins(template, rights) : []),
    ],
  });
  // Plugin views that paint, such as code highlighting, read the view's document.
  const dom = document.createElement('div');
  const view = headlessView({
    dom,
    get state() {
      return state;
    },
    dispatch: (tr: Transaction) => apply(tr),
  });
  const views = state.plugins.flatMap((plugin) =>
    plugin.spec.view ? [plugin.spec.view(view)] : [],
  );
  const apply = (tr: Transaction) => {
    const previous = state;
    state = state.apply(tr);
    for (const each of views) each.update?.(view, previous);
  };
  const options = {
    suggesting: rights.suggesting ?? false,
    author: name,
    decides: rights.edit && rights.decide,
  };
  const keys = createDocumentKeys(documentSchema);
  // The view as the undo commands see it, committing through the dispatch body.
  const committing = () =>
    headlessView({
      dom,
      get state() {
        return state;
      },
      dispatch: (tr: Transaction) => writer.dispatch(tr),
      editable: true,
      isDestroyed: false,
    });
  const writer: GuardedWriter = {
    get state() {
      return state;
    },
    dispatch: (tr) => apply(writerChange(tr, state, options)),
    raw: apply,
    select(from, to = from) {
      apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
    },
    type(text) {
      writer.dispatch(state.tr.insertText(text));
    },
    typeWithRules(text) {
      for (const letter of text) {
        const { from, to } = state.selection;
        const plain = () => state.tr.insertText(letter, from, to);
        // Typing rules change the document through the view, as the writer's typing does.
        const typing = headlessView({ dom, state, dispatch: writer.dispatch, composing: false });
        const taken = state.plugins.some((plugin) =>
          plugin.props.handleTextInput?.call(plugin, typing, from, to, letter, plain),
        );
        if (!taken) writer.dispatch(plain());
      }
    },
    key(name) {
      const command = keys[name];
      if (!command) throw new Error(`No key ${name}.`);
      command(state, writer.dispatch);
    },
    run(command) {
      command(state, writer.dispatch);
    },
    // The undo and redo commit through the editor's dispatch body, as the editor's view does.
    undo: () => undoCommand(state, writer.dispatch, committing()),
    redo: () => redoCommand(state, writer.dispatch, committing()),
    refusal: () => getSuggestionRefusal(state)?.reason ?? null,
    view: committing,
  };
  return { writer, flush: () => scheduled.splice(0).forEach((run) => run()) };
}

// Whether a record holds a value for each of the names.
const hasEvery = <Name extends string, V>(
  record: Partial<Record<Name, V>>,
  names: readonly Name[],
): record is Record<Name, V> => names.every((name) => record[name] !== undefined);

/**
 * A guarded room holding `content`, with one writer for each entry of `rights`, and `sync`, which
 * sends each writer's changes through the guard and brings everyone up to date.
 */
export function guardedWriters<Name extends string>(
  content: StoredNode[],
  rights: Readonly<Record<Name, WriterRights>>,
  options: GuardedRoomOptions = {},
) {
  const stored = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  );
  let next = 0;
  // Every element has its id, as a room a host seeds holds them (DOCE-COLLAB-7.5).
  const start = withElementIds(stored.doc, {
    newId: () => (next += 1).toString(16).padStart(8, 'e'),
  });
  const seed = new Doc();
  writeContent(seed.get(CONTENT_TYPE), start);
  return writersIn(seed, rights, options);
}

/**
 * `guardedWriters` in a room a host seeds with a stored document as a room server does
 * (`encodeRoomDocument`, DOCE-COLLAB-6.2), its format version and template pin with it.
 */
export function guardedWritersOn<Name extends string>(
  file: DocumentFile,
  rights: Readonly<Record<Name, WriterRights>>,
  options: GuardedRoomOptions = {},
) {
  let next = 0;
  const seed = new Doc();
  applyUpdate(
    seed,
    encodeRoomDocument(file, {
      schema: documentSchema,
      newId: () => (next += 1).toString(16).padStart(8, 'e'),
      pageTemplate: options.seedRegions === false ? undefined : options.template,
    }),
  );
  return writersIn(seed, rights, options);
}

function writersIn<Name extends string>(
  seed: Doc,
  rights: Readonly<Record<Name, WriterRights>>,
  options: GuardedRoomOptions,
) {
  const start = expectPresent(readContent(documentSchema, seed.get(CONTENT_TYPE)));
  const relay = guardedRelay(seed, rights, options.reference ?? false);
  const names = keysOf(rights);
  const made = names.map((name, index) =>
    writerOf(start, relay.join(name, index + 1), name, rights[name], options.template),
  );
  // Each editor's mount step, as the editor sends it once its layout is up.
  if (options.template)
    for (const { writer } of made)
      writer.raw(writer.state.tr.setMeta(documentSectionsKey, true).setMeta('addToHistory', false));
  const sync = () => {
    for (let pass = 0; pass < 3; pass += 1) {
      for (const each of made) each.flush();
      relay.send();
    }
    for (const each of made) each.flush();
  };
  const writers: Partial<Record<Name, GuardedWriter>> = {};
  names.forEach((name, index) => {
    writers[name] = expectPresent(made[index]).writer;
  });
  if (!hasEvery(writers, names)) throw new Error('A writer is missing.');
  return {
    writers,
    sync,
    /** Deliver pending network updates while keeping each editor's scheduled replay paused. */
    deliver: () => relay.send(),
    /** The writers the room cut off, in order. */
    refused: relay.refused,
    /** The writers whose change the room refused as a conflict, in order. */
    conflicted: relay.conflicted,
    /** Where the reference guard, reading the whole document, answered otherwise. */
    disagreements: relay.disagreements,
    /** What an independent reader sees on connecting to the committed revision. */
    lateJoin() {
      const peer = new Doc();
      applyUpdate(peer, encodeStateAsUpdate(relay.room));
      const doc = readContent(documentSchema, peer.get(CONTENT_TYPE));
      peer.destroy();
      return doc;
    },
    /** The document the room holds. */
    room: () => readContent(documentSchema, relay.room.get(CONTENT_TYPE)),
  };
}
