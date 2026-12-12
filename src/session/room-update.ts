import type { EditorState } from 'prosemirror-state';
import { isFunction } from '../utils/value-guards.js';
import type { DocumentSession, SessionStateUpdate } from './document-session.js';
import type { RoomBinding } from './room-binding.js';
import type { RoomRun } from './room-session.js';

function updatedState(update: SessionStateUpdate, shown: EditorState, held: EditorState) {
  if (isFunction(update)) return update(held);
  return held === shown ? update : held;
}

function commitUpdate(
  run: RoomRun,
  binding: RoomBinding,
  { state, held }: { state: EditorState; held: EditorState },
) {
  const isCurrent = () => !run.signal.aborted && run.current.room?.binding === binding;
  const { document } = run.stores;
  const before = document.get();
  if (!before || !isCurrent() || !binding.owns(state)) return;
  if (!run.stores.connection.get()?.gate.editable && state.doc !== held.doc && !binding.bound)
    return;
  const next = state.doc === held.doc ? binding.held(state) : binding.write(state, held);
  // A provider can replace the shared document synchronously while the write is sent.
  const current = document.get();
  if (current?.state === before.state && next !== current.state && isCurrent())
    document.set({ ...current, state: next });
}

/**
 * Makes an unbound change on what the room currently holds. A whole state can replace
 * what the session showed only while the room still holds that content.
 */
export function roomUpdate(run: RoomRun): DocumentSession['update'] {
  const { document } = run.stores;
  return (update) => {
    const shown = document.get();
    const binding = run.current.room?.binding;
    if (!shown || !binding?.owns(shown.state) || run.signal.aborted) return;
    if (run.current.room?.reloading.get()) return;
    const held = binding.held(shown.state);
    const state = updatedState(update, shown.state, held);
    if (run.current.takePin && binding.owns(state)) {
      run.current.takePin(state);
      return;
    }
    commitUpdate(run, binding, { held, state });
  };
}
