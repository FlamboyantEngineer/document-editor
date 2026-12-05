// A room provider, such as collaboration-tools' `createRoomProvider`, as the room connection a
// host's collaboration adapter returns (`RoomConnection`), with no dependency on its package.

import type {
  RoomConnection,
  RoomOrigin,
  RoomReload,
  RoomState,
} from '../host/session-adapters.js';

/** What the session reads from a room provider; collaboration-tools' provider has it all. */
export interface RoomProviderLike<Doc, Awareness> {
  readonly doc: Doc;
  readonly awareness: Awareness;
  getState(): RoomState;
  subscribe(listener: (state: RoomState) => void): () => void;
  whenStored(): Promise<boolean>;
  getUnconfirmedUpdates(): Uint8Array[];
  onReload(listener: (reload: RoomReload<Doc>) => void): () => void;
  isRemoteOrigin(origin: RoomOrigin): boolean;
  destroy(): void;
}

// What a call does until it is given its work.
const nothing = (): void => undefined;

// Resolves once the provider first syncs; rejects once it is refused or closed first.
function firstSync(provider: RoomProviderLike<unknown, unknown>) {
  let stop: () => void = nothing;
  let close: () => void = nothing;
  const wait = new Promise<void>((resolve, reject) => {
    close = () => reject(new Error('The connection was closed.'));
    const settle = (state: RoomState) => {
      if (state.synced) resolve();
      else if (state.refusal !== null) reject(new Error(state.refusal));
      else return false;
      return true;
    };
    if (!settle(provider.getState())) stop = provider.subscribe(settle);
  });
  // A provider may deliver its current state before subscribe returns.
  const whenSynced = wait.finally(() => stop());
  void whenSynced.catch(() => undefined);
  return { whenSynced, close };
}

/**
 * The connection a room provider keeps: its document, awareness and state, its first sync, and its
 * receipts. Closing the connection destroys the provider (DOCE-SESSION-3.7).
 */
export function roomConnection<Doc, Awareness>(
  provider: RoomProviderLike<Doc, Awareness>,
): RoomConnection<Doc, Awareness> {
  const { whenSynced, close } = firstSync(provider);
  let closed = false;
  return {
    // The provider's document changes when it reloads.
    get doc() {
      return provider.doc;
    },
    awareness: provider.awareness,
    state: () => provider.getState(),
    subscribe: (onState) => provider.subscribe(onState),
    whenSynced,
    whenStored: () => provider.whenStored(),
    isRemoteOrigin: (origin) => provider.isRemoteOrigin(origin),
    unconfirmedUpdates: () => provider.getUnconfirmedUpdates(),
    onReload: (listener) => provider.onReload(listener),
    close: () => {
      if (closed) return;
      closed = true;
      close();
      provider.destroy();
    },
  };
}
