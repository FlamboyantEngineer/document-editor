import type { Doc } from '@y/y';
import type { EditorState } from 'prosemirror-state';
import { gateCapabilities } from '../collab/connection.js';
import type { HostError, SavedState } from '../host/adapters.js';
import { hostResult } from '../host/host-result.js';
import type { RoomReload } from '../host/session-adapters.js';
import type { TemplateFile, TemplatePin } from '../model/format/template-format.js';
import type { SessionDocument } from './document-session.js';
import { loadPinnedTemplate, samePin } from './open-document.js';
import type { RoomBinding } from './room-binding.js';
import { readConnection, watchRoomPin } from './room-follow.js';
import { type OpenedRoom, roomContent, roomFailure } from './room-open.js';
import { withRefusedTyping } from './room-refused-typing.js';
import { keepRoomSelection } from './room-selection.js';
import type { RoomRun } from './room-session.js';
import { defaultState } from './store-session.js';

interface ReloadingRoom {
  run: RoomRun;
  room: OpenedRoom;
  binding: RoomBinding;
  previous: SessionDocument;
  reload?: RoomReload<Doc> | undefined;
}

const isCurrentReload = ({ run, room, binding }: ReloadingRoom) =>
  !run.signal.aborted && run.current.room === room && room.binding === binding;

function failReload(context: ReloadingRoom, error: HostError) {
  if (!isCurrentReload(context)) return;
  context.room.unreadable.set(error);
  if (isCurrentReload(context)) context.room.reloading.set(false);
}

function completeReload(context: ReloadingRoom) {
  const { run, room, reload, previous } = context;
  if (!isCurrentReload(context)) return;
  room.retryTemplate = undefined;
  room.unreadable.set(null);
  if (!isCurrentReload(context)) return;
  room.reloading.set(false);
  if (!isCurrentReload(context) || !reload) return;
  const notice = { reason: reload.reason, previous: previous.state.doc };
  run.stores.lastReload.set(notice);
}

// The shown state with what the writer typed in their own insertion that the room refused, in the
// reloads not shown yet, written again as new insertions of theirs and sent to the room as one
// change (DOCE-SESSION-3.11). Called only for the reload that is shown.
function restoreRefused({ run, room, binding }: ReloadingRoom, state: EditorState): EditorState {
  const { pending, restored } = room.refusedTyping;
  if (!pending.length) return state;
  // The visible document is locked during template loading. Replay uses the current host grant
  // and the room connection's gate, independent of that temporary lock.
  const { gate } = readConnection(room.connection.getState(), room);
  const capabilities = gateCapabilities(run.follow.granted(room.capabilities), gate);
  const suggestsOnly = !capabilities.edit && capabilities.suggest;
  const edits = capabilities.edit;
  const author = run.options.host.identity.currentPerson().id;
  const readings = pending.splice(0);
  if (!author || (!edits && !suggestsOnly)) return state;
  let next = state;
  const added: string[] = [];
  for (const reading of readings) {
    const made = withRefusedTyping(next, reading, { author, suggestsOnly, edits, restored });
    next = made.state;
    added.push(...made.added);
  }
  if (next === state) return state;
  // A provider can report a second refusal while the write is still notifying listeners.
  for (const id of added) restored.add(id);
  return binding.write(next, state);
}

function showReload(
  context: ReloadingRoom,
  {
    pin,
    template,
    saved,
  }: { pin: TemplatePin | null; template: TemplateFile; saved: SavedState | null },
) {
  const { run, binding, previous } = context;
  const { options, stores } = run;
  if (!isCurrentReload(context)) return;
  const content = roomContent(binding);
  if (!content.ok) return failReload(context, content.error);
  const doc = content.value ?? options.schema.topNodeType.createAndFill();
  if (!doc) return;
  const create = options.createState ?? defaultState(options.schema);
  const made = stores.withTemplate(template, () =>
    create(doc, { ...stores.context, room: { plugins: binding.plugins } }),
  );
  const kept = keepRoomSelection(made, previous.state.selection);
  if (!isCurrentReload(context) || !samePin(binding.pin(), pin)) return;
  const state = restoreRefused(context, kept);
  const shown = stores.document.get();
  if (!shown || !isCurrentReload(context) || !samePin(binding.pin(), pin)) return;
  const changed = !samePin(shown.pin, pin);
  watchRoomPin(run, binding);
  stores.document.set({
    ...shown,
    state,
    pin,
    template,
    templateUpdate: changed ? null : shown.templateUpdate,
  });
  if (changed && isCurrentReload(context)) run.follow.followTemplate(pin, saved);
  completeReload(context);
}

async function loadReloadTemplate(
  context: ReloadingRoom,
  pin: TemplatePin | null,
  isLatest: () => boolean,
): Promise<void> {
  if (!isCurrentReload(context)) return;
  const { run, binding } = context;
  const loaded = await hostResult(() => loadPinnedTemplate(run.options.host, pin, run.signal));
  if (!isCurrentReload(context) || !isLatest() || !samePin(binding.pin(), pin)) return;
  if (loaded.ok) showReload(context, { pin, ...loaded.value });
  else
    failReload(context, {
      ...loaded.error,
      message:
        loaded.error.message ?? 'The room template could not be loaded. Retry to continue editing.',
    });
}

function followReloadTemplate(context: ReloadingRoom) {
  const { run, room, binding, previous } = context;
  let latest = 0;
  const follow = (pin: TemplatePin | null) => {
    if (!isCurrentReload(context)) return;
    if (samePin(previous.pin, pin)) {
      ++latest;
      showReload(context, { pin, template: previous.template, saved: null });
    } else {
      const load = async () => {
        const request = ++latest;
        const current = () => request === latest && isCurrentReload(context);
        room.reloading.set(true);
        try {
          await loadReloadTemplate(context, pin, current);
        } catch (error) {
          if (current()) failReload(context, roomFailure(error));
        }
        return current() && !room.unreadable.get();
      };
      room.retryTemplate = load;
      void load();
    }
  };
  watchRoomPin(run, binding, follow);
  follow(binding.pin());
}

/** Rebinds a refused change's replacement content and template together (DOCE-SESSION-3.11). */
export function reloadRoom(run: RoomRun, room: OpenedRoom, reload?: RoomReload<Doc>) {
  const previous = run.stores.document.get();
  if (run.signal.aborted || run.current.room !== room || !previous) return;
  run.current.stopPin();
  const binding = room.rebind(reload?.doc ?? room.connection.doc);
  room.binding = binding;
  // Read now, while the previous document still holds the refused text; written once shown.
  if (reload) {
    run.drafts.stop();
    const refused = binding.refused(reload);
    if (refused) room.refusedTyping.pending.push(refused);
    void run.drafts.start(room);
  }
  followReloadTemplate({ run, room, binding, previous, reload });
}
