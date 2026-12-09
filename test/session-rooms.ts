// Shared rooms for document sessions, in the same process: a collaboration-tools room server seeded
// from documents, connected through its in-process sockets (`./testing`), and the collaboration
// adapter a host passes to open its documents in room mode. For tests and labs.

import {
  createRoomProvider,
  type RoomProvider,
} from '@flamboyantengineer/collaboration-tools/client';
import {
  createMemoryPersistence,
  createRoomServer,
  type RoomEvents,
  type RoomLogger,
  type RoomPersistence,
  type RoomServer,
  type RoomWriteRules,
} from '@flamboyantengineer/collaboration-tools/server';
import {
  connectToServer,
  type PairedSocket,
} from '@flamboyantengineer/collaboration-tools/testing';
import { Doc } from '@y/y';
import { encodeRoomDocument } from '../src/collab/convert.js';
import { restoreRoomDraft } from '../src/collab/offline.js';
import type { CollaborationAdapter } from '../src/host/session-adapters.js';
import type { DocumentFile } from '../src/model/index.js';
import { isFunction } from '../src/utils/value-guards.js';
import { documentSchema } from './document-markup.js';
import { expectPresent } from './narrowing.js';

/** A room's first state: a stored document, or a Yjs update the caller built, such as with threads. */
export type SessionRoomDocument =
  { id: string; content: DocumentFile } | { id: string; seed: Uint8Array };

/** Rooms for documents, and the readers who may only read them. */
export interface SessionRoomsOptions {
  documents: readonly SessionRoomDocument[];
  /** The people the rooms admit read-only. */
  readers?: readonly string[];
  /** The people the rooms refuse. */
  refused?: readonly string[];
  /** Where the rooms are stored. Defaults to memory; a room that starts over always is. */
  persistence?: RoomPersistence | undefined;
  /** The rooms' write rules, such as a guard, or each room's; none by default. */
  rules?: RoomWriteRules | ((room: string) => RoomWriteRules | null) | undefined;
  /** Where the server reports what an operator should see, such as refused writes. */
  logger?: RoomLogger | undefined;
  /** What happens in the rooms, such as a guard repaired after its self-check. */
  events?: RoomEvents | undefined;
  /**
   * How long after a change, and at most after the first one not stored, the server stores a room:
   * 20 and 100 ms by default, so tests see their changes stored soon; a lab that times typing
   * takes a room server's own defaults, 2 and 10 s, as storing a long room costs its page's time.
   */
  store?: { readonly debounceMs: number; readonly maxDebounceMs: number } | undefined;
}

export interface SessionRooms {
  readonly server: RoomServer;
  /**
   * The collaboration adapter for a person, whose connections the rooms admit as them. With
   * `offline`, its first connection stays down until its provider's `connect()`, as a reader who
   * opens with no network.
   */
  adapter(person: string, options?: { offline?: boolean }): CollaborationAdapter<Doc>;
  /** The providers opened so far, in order. */
  readonly providers: readonly RoomProvider[];
  /** The provider a person opened last, to take them offline and back. */
  providerOf(person: string): RoomProvider | null;
  /** The sockets opened so far, in order, to drop or deafen. */
  readonly sockets: readonly PairedSocket[];
  /**
   * Starts every room over from `documents` on a new server, as a room server that lost its rooms
   * would: each room takes a new generation, and connections of the older one are refused.
   */
  startOver(documents: SessionRoomsOptions['documents']): Promise<void>;
  close(): Promise<void>;
}

/** A room's first state: the document's content and its template pin, as one Yjs update. */
export function roomSeed(content: DocumentFile): Uint8Array {
  return encodeRoomDocument(content, { schema: documentSchema });
}

type ServerOptions = Pick<
  SessionRoomsOptions,
  'readers' | 'refused' | 'persistence' | 'rules' | 'logger' | 'events' | 'store'
>;

function startServer(
  documents: SessionRoomsOptions['documents'],
  {
    readers = [],
    refused = [],
    persistence = createMemoryPersistence(),
    store = { debounceMs: 20, maxDebounceMs: 100 },
    ...host
  }: ServerOptions,
) {
  const { rules } = host;
  return createRoomServer({
    storeDebounceMs: store.debounceMs,
    storeMaxDebounceMs: store.maxDebounceMs,
    host: {
      seeds: {
        seed: (room) => {
          const found = documents.find((document) => document.id === room);
          if (!found) return Promise.resolve(null);
          return Promise.resolve('seed' in found ? found.seed : roomSeed(found.content));
        },
      },
      auth: {
        admit: ({ token }) => {
          const person = token ?? 'guest';
          if (refused.includes(person)) return Promise.resolve({ ok: false, reason: 'forbidden' });
          const access = readers.includes(person) ? 'read-only' : 'read-write';
          // The server shows each person as admitted, so the rooms admit them by name.
          return Promise.resolve({ ok: true, actor: { id: person, name: person }, access });
        },
      },
      persistence,
      permissions: {
        rulesFor: (room) => (isFunction(rules) ? rules(room) : (rules ?? null)),
      },
      logger: host.logger,
      events: host.events,
    },
  });
}

/** Rooms for `documents` on a room server in this process (DOCE-SESSION-3.7). */
export function createSessionRooms({ documents, ...options }: SessionRoomsOptions): SessionRooms {
  let server = startServer(documents, options);
  let paired = connectToServer(server);
  const sockets: PairedSocket[] = [];
  const createSocket: typeof paired.createSocket = (...args) => {
    const socket = paired.createSocket(...args);
    sockets.push(expectPresent(paired.sockets.at(-1)));
    return socket;
  };
  const providers: RoomProvider[] = [];
  const opened = new Map<string, RoomProvider>();
  return {
    get server() {
      return server;
    },
    providers,
    sockets,
    providerOf: (person) => opened.get(person) ?? null,
    adapter: (person, { offline = false } = {}) => {
      let down = offline;
      return {
        connect: (documentId, options) => {
          // A draft's state first, so the provider names its generation (DOCE-SESSION-6.8).
          const doc = new Doc();
          if (options?.draft) restoreRoomDraft(doc, options.draft);
          const provider = createRoomProvider({
            endpoint: 'ws://in-process.test/rooms',
            room: documentId,
            doc,
            getToken: () => person,
            createSocket,
            unconfirmedUpdates: options?.draft?.unconfirmed ?? [],
            connect: !down,
          });
          down = false;
          providers.push(provider);
          opened.set(person, provider);
          return Promise.resolve({ ok: true, value: provider });
        },
      };
    },
    async startOver(next) {
      await server.close();
      server = startServer(next, { ...options, persistence: undefined });
      paired = connectToServer(server);
    },
    async close() {
      for (const provider of providers) provider.destroy();
      await server.close();
    },
  };
}
