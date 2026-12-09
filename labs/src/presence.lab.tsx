// Presence and connection: two people in one shared room on a collaboration-tools server running in
// this page, their editors at different widths. Each shows the other's caret and selection on the
// same text, and the connection's phase in its status bar. Grace's editor opens from a cached
// state of the room or fresh, online or not, with read-write or read-only access or refused; the
// room can be replaced by a new generation, which locks both editors. Below, two copies of a
// document in store mode show each other's selection by element address.

import {
  createRoomProvider,
  type RoomProvider,
} from '@flamboyantengineer/collaboration-tools/client';
import {
  createMemoryPersistence,
  createRoomServer,
  type RoomServer,
} from '@flamboyantengineer/collaboration-tools/server';
import { connectToServer } from '@flamboyantengineer/collaboration-tools/testing';
import { applyUpdate, Doc } from '@y/y';
import { EditorState } from 'prosemirror-state';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  createAwarenessPresence,
  createConnectionGate,
  createRoomSync,
  encodeRoomDocument,
  getConnectionPhase,
} from '../../src/collab/index.js';
import { ConnectionStatus, DocumentEditor, DocumentPresence } from '../../src/components/index.js';
import { createDocumentEditing, createPresence } from '../../src/engine/index.js';
import {
  BASE_TEMPLATE,
  BASE_TEMPLATE_ID,
  createDocumentSchema,
  type DocumentFile,
  readDocumentFile,
  resolveTemplateFile,
} from '../../src/model/index.js';
import { ChoiceSelect } from './choice-select.js';
import { heading, text } from './lab-document.js';
import { markReadyWhenSettled } from './lab-ready.js';
import { PresenceByAddress } from './presence-by-address.js';
import { LAB_FONTS } from './served-fonts.js';

const schema = createDocumentSchema();

const TEMPLATE = resolveTemplateFile(BASE_TEMPLATE, {
  loadTemplate: (id) => (id === BASE_TEMPLATE_ID ? BASE_TEMPLATE : null),
  baseTemplateId: BASE_TEMPLATE_ID,
});

const DOCUMENT: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        { ...heading(1, 'Shared notes'), attrs: { level: 1, id: 'a0000001' } },
        {
          type: 'paragraph',
          attrs: { id: 'a0000002' },
          content: [
            text(
              'Both people hold this document. The narrow editor wraps its lines elsewhere, yet each caret stays on the same word: select one in either editor to see it in the other.',
            ),
          ],
        },
        {
          type: 'paragraph',
          attrs: { id: 'a0000003' },
          content: [text('The room keeps every change until both editors have it.')],
        },
      ],
    },
  ],
};

const EMPTY: DocumentFile = {
  formatVersion: 1,
  sections: [{ name: null, content: [{ type: 'paragraph' }] }],
};

// The room's seed, which a cached state of the room also holds, so opening from it adds nothing.
const SEED = encodeRoomDocument(DOCUMENT, { schema });

type Access = 'read-write' | 'read-only' | 'refused';

const PEOPLE = {
  ada: { id: 'ada', name: 'Ada Lovelace' },
  grace: { id: 'grace', name: 'Grace Hopper' },
} as const;

const PEOPLE_BY_ID: ReadonlyMap<string, (typeof PEOPLE)[keyof typeof PEOPLE]> = new Map(
  Object.values(PEOPLE).map((person) => [person.id, person]),
);

// Grace's access, read by the server when she connects.
const access = new Map<string, Access>([
  ['ada', 'read-write'],
  ['grace', 'read-write'],
]);

function createServer(): RoomServer {
  return createRoomServer({
    host: {
      seeds: { seed: () => Promise.resolve(SEED) },
      auth: {
        admit: ({ token }) => {
          const id = token ?? 'guest';
          const given = access.get(id) ?? 'read-write';
          return Promise.resolve(
            given === 'refused'
              ? { ok: false, reason: 'forbidden' }
              : // The server publishes the admitted actor as each person's presence user.
                { ok: true, actor: PEOPLE_BY_ID.get(id) ?? { id }, access: given },
          );
        },
      },
      persistence: createMemoryPersistence(),
    },
  });
}

// The page's room server, which "Replace the room" swaps for a new one with a new generation.
let sockets = connectToServer(createServer());
const providers = new Set<RoomProvider>();

function replaceRoom() {
  sockets = connectToServer(createServer());
  for (const provider of providers) {
    provider.disconnect();
    provider.connect();
  }
}

interface PersonProps {
  person: (typeof PEOPLE)[keyof typeof PEOPLE];
  /** Whether the editor opens from a cached state of the room. */
  cached: boolean;
  online: boolean;
}

// One person's editor: their provider, the editor state bound to it once it may be, and the
// connection's phase.
function PersonEditor({ person, cached, online }: PersonProps) {
  const provider = useMemo(() => {
    const doc = new Doc();
    if (cached) applyUpdate(doc, SEED);
    const created = createRoomProvider({
      endpoint: 'ws://in-process.test/rooms',
      room: 'lab',
      doc,
      getToken: () => person.id,
      createSocket: (...args) => sockets.createSocket(...args),
      connect: false,
    });
    providers.add(created);
    return created;
  }, [person.id, cached]);
  useEffect(
    () => () => {
      providers.delete(provider);
      provider.destroy();
    },
    [provider],
  );
  useEffect(() => {
    if (online) provider.connect();
    else provider.disconnect();
  }, [provider, online]);
  const [room, setRoom] = useState(() => provider.getState());
  useEffect(() => provider.subscribe(setRoom), [provider]);
  const phase = getConnectionPhase(room);
  const [hasSynced, setHasSynced] = useState(false);
  if (room.synced && !hasSynced) setHasSynced(true);
  // Without a cached state, the editor binds the room only once it has synced, so it never
  // writes its own document into a room that already holds one.
  const bound = cached || hasSynced;
  const gate = createConnectionGate(phase, { cached, hasSynced });
  return (
    <PersonDocument
      key={bound ? 'bound' : 'waiting'}
      person={person}
      provider={provider}
      bound={bound}
      editable={gate.editable}
      status={<ConnectionStatus phase={phase} isEditable={gate.editable} />}
    />
  );
}

interface PersonDocumentProps {
  person: PersonProps['person'];
  provider: RoomProvider;
  /** Whether the editor state runs the sync and presence plugins on the provider. */
  bound: boolean;
  editable: boolean;
  status: ReactNode;
}

// The editor state for one provider: an empty document, which the room's replaces once bound.
function createPersonState({ person, provider, bound }: PersonDocumentProps): EditorState {
  const plugins = [
    createPresence(),
    ...createDocumentEditing(schema, { history: false, author: () => person.id }),
  ];
  if (bound) {
    plugins.push(
      createAwarenessPresence({
        awareness: provider.awareness,
        user: person,
        idleAfter: 30_000,
      }),
      createRoomSync({
        doc: provider.doc,
        isRemoteOrigin: (origin) => provider.isRemoteOrigin(origin),
      }),
    );
  }
  return EditorState.create({ doc: readDocumentFile(EMPTY, schema).doc, plugins });
}

function PersonDocument(props: PersonDocumentProps) {
  const [state, setState] = useState(() => createPersonState(props));
  return (
    <DocumentEditor
      state={state}
      onStateChange={setState}
      template={TEMPLATE}
      layout="web"
      isEditable={props.editable}
      toolbar={false}
      aria-label={`${props.person.name}’s document`}
      statusBar={{
        // Without a toolbar, the people in the room show in the status bar.
        arrange: (items) => [
          { id: 'presence', side: 'start', content: <DocumentPresence /> },
          ...items,
          { id: 'connection', side: 'end', content: props.status },
        ],
      }}
      host={{ fonts: LAB_FONTS }}
    />
  );
}

function Lab() {
  const [graceCached, setGraceCached] = useState(true);
  const [graceOnline, setGraceOnline] = useState(true);
  const [graceAccess, setGraceAccess] = useState<Access>('read-write');
  const [opened, setOpened] = useState(0);
  const reopen = () => setOpened((count) => count + 1);
  return (
    <>
      <div className="lab-controls">
        <fieldset>
          <legend>Grace’s editor</legend>
          <label>
            Opens{' '}
            <select
              value={graceCached ? 'cached' : 'fresh'}
              onChange={(event) => {
                setGraceCached(event.target.value === 'cached');
                reopen();
              }}
            >
              <option value="cached">From a cached state</option>
              <option value="fresh">Fresh</option>
            </select>
          </label>
          <label>
            Access{' '}
            <ChoiceSelect
              value={graceAccess}
              choices={[
                ['read-write', 'Read and write'],
                ['read-only', 'Read only'],
                ['refused', 'Refused'],
              ]}
              onChange={(value) => {
                access.set('grace', value);
                setGraceAccess(value);
                reopen();
              }}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={graceOnline}
              onChange={(event) => setGraceOnline(event.target.checked)}
            />{' '}
            Grace online
          </label>
          <button type="button" onClick={reopen}>
            Reopen Grace’s editor
          </button>
        </fieldset>
        <button type="button" onClick={replaceRoom}>
          Replace the room
        </button>
      </div>
      <div className="lab-presence">
        <section className="lab-presence__pane" aria-label={PEOPLE.ada.name}>
          <h2>{PEOPLE.ada.name}</h2>
          <PersonEditor person={PEOPLE.ada} cached online />
        </section>
        <section
          className="lab-presence__pane lab-presence__pane--narrow"
          aria-label={PEOPLE.grace.name}
        >
          <h2>{PEOPLE.grace.name}</h2>
          <PersonEditor
            key={opened}
            person={PEOPLE.grace}
            cached={graceCached}
            online={graceOnline}
          />
        </section>
      </div>
      <PresenceByAddress />
    </>
  );
}

const root = document.getElementById('lab-editor');
if (root) {
  createRoot(root).render(<Lab />);
  markReadyWhenSettled();
}
