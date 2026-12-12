import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { mergeRoomDraft } from '../collab/offline.js';
import { createRoomScope } from '../collab/room-scope.js';
import { movedDocument } from '../engine/template-move.js';
import type { HostResult, SavedState } from '../host/adapters.js';
import { hostResult } from '../host/host-result.js';
import type { DocumentFile } from '../model/format/document-format.js';
import type { TemplateFile } from '../model/format/template-format.js';
import type { SessionDocument } from './document-session.js';
import type { MergeConflict } from './merge.js';
import { failure, loadPinnedTemplate, samePin } from './open-document.js';
import { readConnection } from './room-follow.js';
import { type OpenedRoom, roomContent, type RoomDraft } from './room-open.js';
import type { RoomRun } from './room-session.js';
import { roomRefusal } from './room-status.js';
import { withCapabilities } from './session-follow.js';
import { defaultState } from './store-session.js';

export interface RoomChoices {
  conflicts: readonly MergeConflict[];
  placements: DocumentFile | null;
}

interface RoomReading {
  document: SessionDocument;
  saved: SavedState | null;
  choices: RoomChoices;
}

// Plan against the new generation before asking the host for the template. A failed lookup
// must leave both the fresh room and the refused draft intact for another attempt.
function planRecovery(
  room: OpenedRoom,
  run: RoomRun,
  { draft, draftTemplate }: { draft: RoomDraft | null; draftTemplate?: TemplateFile | undefined },
) {
  const { schema, fieldKey } = run.options;
  const pin = room.binding.pin();
  const stored = draft ?? room.draft;
  const choices: RoomChoices = {
    conflicts: stored?.conflicts ?? [],
    placements: stored?.placements ?? null,
  };
  if (!draft?.unconfirmed.length) return { pin, choices, recovery: null };
  const before = room.binding.content() ?? schema.topNodeType.createAndFill();
  if (!before) throw new Error('The schema cannot make an empty document.');
  const merge = mergeRoomDraft(EditorState.create({ doc: before }), draft, {
    schema,
    pin,
    draftTemplate,
    scope: createRoomScope(room.binding.shared, fieldKey),
    onDeletedPlacements: (content) => {
      choices.placements = content;
    },
  });
  choices.conflicts = [...choices.conflicts, ...merge.leftovers];
  return {
    pin: merge.pin === undefined ? pin : merge.pin,
    choices,
    recovery: {
      before,
      after: merge.transaction?.doc ?? before,
      competing: merge.leftovers.find((entry) => entry.template)?.template,
    },
  };
}

// During an active reconnect the previous template is already available. On a cold open
// of competing pins, resolve the offline template to distinguish owned sections from edits.
async function planTemplates(room: OpenedRoom, run: RoomRun, draft: RoomDraft | null) {
  const shown = run.stores.document.get();
  const plan = planRecovery(room, run, { draft, draftTemplate: shown?.template });
  const local = plan.recovery?.competing?.mine;
  if (!local || (shown && samePin(local, shown.pin))) return { ok: true as const, value: plan };
  const lookup = await loadPinnedTemplate(run.options.host, local, run.signal);
  if (!lookup.ok) return lookup;
  return {
    ok: true as const,
    value: planRecovery(room, run, { draft, draftTemplate: lookup.value.template }),
  };
}

export function refusedDraft(room: OpenedRoom) {
  return roomRefusal(room.connection.getState())?.kind === 'conflict' ? room.draft : null;
}

/** Resolves the template and any generation merge before publishing the first usable state. */
export function readOpening(room: OpenedRoom, run: RoomRun, draft: RoomDraft | null) {
  return hostResult<RoomReading>(async () => {
    if (refusedDraft(room)) return { ok: false as const, error: failure('conflict') };
    let latest = await readRoom(room, run, draft);
    // The connection can replace its document again before the completed read is published.
    while (!run.signal.aborted && room.binding.shared !== room.connection.doc)
      latest = await readRoom(room, run, draft);
    return latest;
  });
}

async function readRoom(
  room: OpenedRoom,
  run: RoomRun,
  draft: RoomDraft | null,
): Promise<HostResult<RoomReading>> {
  const { connection } = room;
  const { options, signal } = run;
  const shared = connection.doc;
  if (room.binding.shared !== shared) room.binding = room.rebind(shared);
  const { binding } = room;
  const previous = binding.pin();
  const prepared = await planTemplates(room, run, draft);
  if (!prepared.ok) return prepared;
  const plan = prepared.value;
  const { pin, recovery } = plan;
  const loaded = await hostResult(() => loadPinnedTemplate(options.host, pin, signal));
  if (signal.aborted) return { ok: false, error: failure('unavailable') };
  if (shared !== connection.doc || !samePin(previous, binding.pin()))
    return readRoom(room, run, draft);
  if (!loaded.ok) return loaded;
  const content = roomContent(binding);
  if (!content.ok) return content;
  const held = content.value ?? options.schema.topNodeType.createAndFill();
  if (!held) throw new Error('The schema cannot make an empty document.');
  if (recovery && !held.eq(recovery.before)) return readRoom(room, run, draft);
  return prepareReading(room, run, { plan, held, ...loaded.value });
}

function prepareReading(
  room: OpenedRoom,
  run: RoomRun,
  {
    plan,
    held,
    template,
    saved,
  }: {
    plan: ReturnType<typeof planRecovery>;
    held: ProseMirrorNode;
    template: TemplateFile;
    saved: SavedState | null;
  },
): HostResult<RoomReading> {
  const { connection, binding, capabilities } = room;
  const { options, stores } = run;
  const { pin, choices, recovery } = plan;
  const changed = !samePin(binding.pin(), pin);
  const merged = recovery?.after ?? held;
  const doc = changed || recovery?.competing ? (movedDocument(merged, template) ?? merged) : merged;
  const create = options.createState ?? defaultState(options.schema);
  const state = stores.withTemplate(template, () =>
    create(doc, { ...stores.context, room: { plugins: binding.plugins } }),
  );
  const { gate } = readConnection(connection.getState(), room);
  if (recovery && (!gate.editable || (changed && !run.follow.granted(capabilities).edit)))
    return { ok: false, error: failure('denied', 'The room cannot accept this draft yet.') };
  if (changed) binding.setPin(pin, () => state.doc);
  else if (recovery && !held.eq(doc)) binding.write(state);
  const shown = { state, template, pin, templateUpdate: null };
  const document: SessionDocument = withCapabilities(
    { ...shown, capabilities, editingMode: 'read' },
    capabilities,
    gate,
  );
  return { ok: true, value: { document, saved, choices } };
}
