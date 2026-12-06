// The side panel's built-in panes as host panes: the outline, search and replace, the properties,
// the editor's comments with their open count, and the contributors.

import {
  ChatBubbleCheckGlyph,
  InfoGlyph,
  ListTaskGlyph,
  SearchGlyph,
  UsersGlyph,
} from '@flamboyantengineer/ui-components/core';
import { EmptyState } from '@flamboyantengineer/ui-components/empty-state';
import { type ContextType, useMemo } from 'react';
import {
  DocumentCommentsPanel,
  type EditorComments,
  type SharedCommentThreadsContext,
} from '../document-comments/document-comments.js';
import { DocumentContributors } from './document-contributors.js';
import { DocumentOutline } from './document-outline.js';
import { DocumentProperties } from './document-properties.js';
import { DocumentSearchPane } from './document-search-pane.js';
import type { BuiltInPane, DocumentPane, DocumentSidePanelProps } from './document-side-panel.js';
import type { DocumentPanelsLabels } from './panel-labels.js';

/** What the built-in panes draw on. */
interface BuiltInSources {
  readonly props: DocumentSidePanelProps;
  readonly labels: DocumentPanelsLabels;
  /** The editor's comments, without which there is no comments pane. */
  readonly comments: EditorComments | undefined;
  /** The thread state the editor shares, which the comments pane counts. */
  readonly threads: ContextType<typeof SharedCommentThreadsContext>;
}

// The open threads of the editor's comments that are for the reader, as the pane lists them; null
// while there are none or they are not known.
function openThreads({ comments, threads }: BuiltInSources): number | null {
  if (!comments || threads?.store !== comments.store) return null;
  const { audience } = comments;
  const me = audience ? comments.identity.currentPerson().id : '';
  let open = 0;
  for (const thread of threads.threads.threads.values())
    if (thread.state === 'open' && (audience?.(thread, me) ?? true)) open += 1;
  return open > 0 ? open : null;
}

// The comments panel of the editor's comments. The margin's `filter` is where the pane's starts:
// given as the pane's own, it would hold the pane's choices to it.
function CommentsPane({ comments }: { comments: EditorComments }) {
  const { filter, store, identity, mentions, ...shared } = comments;
  const host = useMemo(
    () => ({ comments: store, identity, mentions }),
    [store, identity, mentions],
  );
  return <DocumentCommentsPanel {...shared} host={host} defaultFilter={filter} />;
}

/** A built-in pane as a host pane. */
export function builtInPane(id: BuiltInPane, sources: BuiltInSources): DocumentPane {
  const { props, labels, comments } = sources;
  const { template } = props;
  switch (id) {
    case 'outline':
      return {
        id,
        label: labels.outline,
        icon: ListTaskGlyph,
        render: () => <DocumentOutline template={template} aria-label={labels.outline} />,
      };
    case 'search':
      return {
        id,
        label: labels.search,
        icon: SearchGlyph,
        render: () => <DocumentSearchPane template={template} />,
      };
    case 'properties':
      return {
        id,
        label: labels.properties,
        icon: InfoGlyph,
        render: () => (
          <DocumentProperties
            template={template}
            labels={labels}
            sections={props.properties?.sections}
            extend={props.properties?.extend}
          />
        ),
      };
    case 'comments':
      return {
        id,
        label: labels.comments,
        icon: ChatBubbleCheckGlyph,
        count: openThreads(sources),
        render: () =>
          comments ? (
            <CommentsPane comments={comments} />
          ) : (
            <EmptyState size="sm" description={labels.commentsUnavailable} />
          ),
      };
    case 'contributors':
      return {
        id,
        label: labels.contributors,
        icon: UsersGlyph,
        render: () => (
          <DocumentContributors
            host={{ identity: props.host?.identity ?? comments?.identity }}
            onShowAuthorshipChange={props.onShowAuthorshipChange}
            labels={labels}
          />
        ),
      };
  }
}
