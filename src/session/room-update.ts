import type { EditorState } from 'prosemirror-state';
import { isFunction } from '../utils/value-guards.js';
import type { DocumentSession, SessionStateUpdate } from './document-session.js';
import type { RoomRun } from './room-session.js';

function updatedState(update: SessionStateUpdate, shown: EditorState, held: EditorState) {
  if (isFunction(update)) return update(held);
  return held === shown ? update : held;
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
    const isCurrent = () => !run.signal.aborted && run.current.room?.binding === binding;
    const held = binding.held(shown.state);
    const state = updatedState(update, shown.state, held);
    const before = document.get();
    if (!before || !isCurrent() || !binding.owns(state)) return;
    const next = state.doc === held.doc ? binding.held(state) : binding.write(state, held);
    // A provider can replace the shared document synchronously while the write is sent.
    const current = document.get();
    if (current?.state === before.state && next !== current.state && isCurrent())
      document.set({ ...current, state: next });
  };
}
