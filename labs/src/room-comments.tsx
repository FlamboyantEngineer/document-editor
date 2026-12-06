// A reader's comments in a shared room: a comment store over the room's `comments` type
// (`createRoomCommentStore`, DOCE-COMMENTS-2.20) for the editor's margin, a control that starts a
// thread an assistant wrote (DOCE-COMMENTS-2.27), and the threads the room holds as a host would
// store them (`readRoomComments`, DOCE-COLLAB-6.8), deleted ones kept as records
// (DOCE-COMMENTS-2.32).

import type { Doc } from '@y/y';
import { type ReactNode, useMemo, useState } from 'react';
import {
  createRoomCommentStore,
  readRoomComments,
  type RoomPermissions,
} from '../../src/collab/index.js';
import type { CommentsHost, DocumentCommentsOptions } from '../../src/components/index.js';
import type { CommentThread, IdentityAdapter } from '../../src/host/index.js';

interface RoomCommentsProps {
  doc: Doc;
  identity: IdentityAdapter;
  documentId: string;
  canComment: boolean;
  /** Whether the reader moderates: the store and the cards let them change anyone's comments. */
  moderates: boolean;
  /**
   * What the room's guard lets the reader do, read at each change, so the store makes no change the
   * guard would refuse (DOCE-COMMENTS-2.39); left out, the store sends whatever the reader does.
   */
  permissions?: (() => RoomPermissions) | undefined;
  /** Draws the editor with the comments' options and the room's comment store and identity. */
  children: (comments: DocumentCommentsOptions, host: CommentsHost) => ReactNode;
}

const MODERATOR = () => ({ moderate: true });

// A thread's line in the export: its id, state, who started it, its comments, deleted ones too,
// and where its stored target puts its text (DOCE-COMMENTS-1.14).
function exportLine(thread: CommentThread): string {
  const deleted = thread.entries.filter((entry) => entry.deletedBy).length;
  const agent = thread.agent ? `, by ${thread.agent}` : '';
  const replies = `${String(thread.entries.length)} comments${deleted ? `, ${String(deleted)} deleted` : ''}`;
  const by = thread.deletedBy ? `, deleted by ${thread.deletedBy}` : '';
  const range = thread.target?.ranges[0];
  const place = range ? `, on “${range.text}” at ${String(range.start)}` : '';
  return `${thread.id}: ${thread.state}${by}${agent} (${replies})${place}`;
}

function ThreadExport({ doc, name }: { doc: Doc; name: string }) {
  const [threads, setThreads] = useState<CommentThread[] | null>(null);
  return (
    <>
      <button type="button" onClick={() => setThreads(readRoomComments(doc))}>
        Export the room’s threads
      </button>
      {threads && (
        <ul aria-label={`${name}'s exported threads`}>
          {threads.map((thread) => (
            <li key={thread.id}>{exportLine(thread)}</li>
          ))}
        </ul>
      )}
    </>
  );
}

const newId = () => Math.random().toString(16).slice(2, 10).padEnd(8, '0');

/** The reader's comments over the room's threads, for the editor's `comments` prop. */
export function RoomComments(props: RoomCommentsProps) {
  const { doc, identity, moderates, permissions } = props;
  const store = useMemo(
    () => createRoomCommentStore({ doc, identity, moderates, permissions }),
    [doc, identity, moderates, permissions],
  );
  const name = identity.currentPerson().name;
  const startAssistantThread = () =>
    void store.create(props.documentId, {
      id: newId(),
      quote: '',
      text: 'The assistant read the scope: two requirements name no time.',
      scope: 'document',
      agent: 'drafting-assistant',
    });
  return (
    <>
      <p>
        <button type="button" onClick={startAssistantThread}>
          Start a thread as the assistant
        </button>{' '}
        <ThreadExport doc={doc} name={name} />
      </p>
      {props.children(
        {
          documentId: props.documentId,
          canComment: props.canComment,
          threadPermissions: moderates ? MODERATOR : undefined,
          presentation: 'cards',
        },
        { comments: store, identity },
      )}
    </>
  );
}
