// The history pane: a document's versions on the editor's RevisionList, grouped with the
// automatic versions folded under named ones. The reader saves a named version, renames and
// restores one, views one in place of the document and compares two; the banner over a version
// shown names it and its template and returns to the document.

import { Banner } from '@flamboyantengineer/ui-components/banner';
import { Button } from '@flamboyantengineer/ui-components/button';
import { Dialog } from '@flamboyantengineer/ui-components/dialog';
import type { MenuEntry } from '@flamboyantengineer/ui-components/menu';
import { TextField } from '@flamboyantengineer/ui-components/text-field';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { useEffect, useRef, useState } from 'react';
import type { VersionChangeDisplay } from '../../engine/version-changes.js';
import { compareVersionSettings } from '../../engine/version-settings.js';
import type { DocumentVersion, EditorHost, EditorPerson, HostResult } from '../../host/adapters.js';
import { type EditorCapabilities, READ_ONLY_CAPABILITIES } from '../../host/capabilities.js';
import type { TemplateFile, TemplatePin } from '../../model/format/template-format.js';
import type { DocumentSession, SessionStateUpdate } from '../../session/document-session.js';
import type { VersionGroup } from '../../session/version-groups.js';
import {
  createDocumentVersions,
  type DocumentVersions,
  type DocumentVersionsOptions,
  type HistoricalView,
} from '../../session/versions.js';
import { usePeople } from '../../utils/use-people.js';
import type {
  CommentsHost,
  DocumentCommentsOptions,
} from '../document-comments/document-comments.js';
import { useSessionValue } from '../document-session/document-session.js';
import { DEFAULT_HISTORY_LABELS, type DocumentHistoryLabels } from './history-labels.js';
import { REVISION_NAME_MAX_LENGTH, type RevisionItem, revisionTime } from './revision-item.js';
import { RevisionList, useRevisionTimeFormat } from './revision-list.js';
import { useVersionPicks } from './use-version-picks.js';
import { rowActionsOf, type VersionActionTarget } from './version-actions.js';

export interface DocumentHistoryProps<R> {
  /** The document's versions (`createDocumentVersions`). */
  versions: DocumentVersions<R>;
  /**
   * What the reader may do: open the history, save and name versions, and edit to restore one.
   * Defaults to the session's live capabilities.
   */
  capabilities?: EditorCapabilities | undefined;
  /** What the reader has now, which a historical view keeps until the reader returns. */
  returnTo: R;
  /** Called with what the reader had before a historical view, once it ends. */
  onReturn: (returnTo: R) => void;
  /** The host's adapters: `identity` names the people who saved versions. */
  host?: Pick<Partial<EditorHost>, 'identity'> | undefined;
  labels?: Partial<DocumentHistoryLabels> | undefined;
  /**
   * Views a version as soon as the reader picks its row. By default picking a row only marks it,
   * for comparing, and its actions offer to view it (`viewRevision`).
   */
  viewOnPick?: boolean | undefined;
  /**
   * The host's own entries in a version's row actions, after View, Rename and Restore, such as
   * branching a new document from that version (DOCE-VERSIONS-4.8).
   */
  versionActions?: ((target: VersionActionTarget) => readonly MenuEntry[]) | undefined;
  className?: string | undefined;
}

export interface DocumentHistoryBannerProps<R> {
  versions: DocumentVersions<R>;
  onReturn: (returnTo: R) => void;
  labels?: Partial<DocumentHistoryLabels> | undefined;
  className?: string | undefined;
}

/** The props a historical view gives the document editor in place of the document's own. */
export interface HistoricalEditorProps {
  /** Captured discussion replaces any live comment provider. */
  comments: DocumentCommentsOptions;
  /**
   * The version's comment store and the reader's identity, which the host puts over its own
   * adapters in the editor's `host` (`{ ...host, ...props.host }`).
   */
  host: CommentsHost;
  state: EditorState;
  onStateChange: (update: SessionStateUpdate) => void;
  /** The template the version pins. */
  template: TemplateFile;
  /** The version's stored pin for exports, or null for the base template. */
  templatePin: TemplatePin | null;
  /** A historical version never accepts changes. */
  isEditable: false;
  /** The older version compared with, or null. */
  compare: { previous: ProseMirrorNode; display?: VersionChangeDisplay | undefined } | null;
}

/**
 * Follows a session's versions while the component is shown, and again whenever the session
 * changes; null until the first are followed. The other options are read when they are.
 */
export function useDocumentVersions<R>(
  options: Omit<DocumentVersionsOptions, 'session'> & { session: DocumentSession | null },
): DocumentVersions<R> | null {
  const [versions, setVersions] = useState<DocumentVersions<R> | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  }, [options]);
  const { session } = options;
  useEffect(() => {
    if (!session) return;
    const opened = createDocumentVersions<R>({ ...latest.current, session });
    // The versions are followed outside React, by this effect, and stop with it.

    setVersions(opened);
    return () => opened.close();
  }, [session]);
  return versions?.session === session ? versions : null;
}

// A host failure as an error the base library's dialogs show.
async function orThrow<T>(result: Promise<HostResult<T>>) {
  const settled = await result;
  if (!settled.ok) throw new Error(settled.error.message ?? settled.error.kind);
}

type People = ReadonlyMap<string, EditorPerson>;

const toRow = (
  version: DocumentVersion,
  { labels, people }: { labels: DocumentHistoryLabels; people: People },
): RevisionItem => {
  const name = version.author === null ? undefined : people.get(version.author)?.name;
  return {
    id: version.revision,
    label: version.label ?? undefined,
    time: version.savedAt,
    person: name === undefined ? undefined : { name },
    summary: labels.versionSummary(version),
  };
};

const toRows = (
  groups: readonly VersionGroup[],
  context: { labels: DocumentHistoryLabels; people: People },
) =>
  groups.map(({ version, folded }) => ({
    ...toRow(version, context),
    children: folded.length ? folded.map((each) => toRow(each, context)) : undefined,
  }));

// Names and saves a new version.
function SaveVersion<R>({
  versions,
  labels,
}: {
  versions: DocumentVersions<R>;
  labels: DocumentHistoryLabels;
}) {
  const [isOpen, setOpen] = useState(false);
  const [name, setName] = useState('');
  return (
    <>
      <Button onPress={() => setOpen(true)}>{labels.saveVersion}</Button>
      <Dialog
        isOpen={isOpen}
        onOpenChange={(open) => {
          setOpen(open);
          if (!open) setName('');
        }}
        title={labels.saveVersionTitle}
        size="sm"
        primaryAction={{
          label: labels.save,
          isDisabled: !name.trim(),
          onPress: async (close) => {
            await orThrow(versions.saveVersion(name.trim()));
            close();
          },
        }}
      >
        <TextField
          label={labels.versionName}
          value={name}
          onChange={setName}
          maxLength={REVISION_NAME_MAX_LENGTH}
          autoFocus
        />
      </Dialog>
    </>
  );
}

/** A document's versions, to save, name, view, compare and restore (DOCE-VERSIONS-4). */
export function DocumentHistory<R>(props: DocumentHistoryProps<R>) {
  const { session } = props.versions;
  const [source, setSource] = useState({ session, key: 0 });
  if (source.session !== session) setSource({ session, key: source.key + 1 });
  return <SessionHistory key={source.key} {...props} />;
}

function useReaderCapabilities<R>({ versions, capabilities }: DocumentHistoryProps<R>) {
  const document = useSessionValue(versions.session.document);
  return capabilities ?? document?.capabilities ?? READ_ONLY_CAPABILITIES;
}

// A revision id, an outstanding request and a confirmation all belong to one session.
function SessionHistory<R>(props: DocumentHistoryProps<R>) {
  const { versions, returnTo, onReturn, viewOnPick = false } = props;
  const capabilities = useReaderCapabilities(props);
  const labels = { ...DEFAULT_HISTORY_LABELS, ...props.labels };
  const list = useSessionValue(versions.list);
  const view = useSessionValue(versions.view);
  const people = usePeople(
    props.host?.identity,
    list.versions.flatMap((version) => version.author ?? []),
  );
  const [error, setError] = useState<string | null>(null);
  const current = list.versions[0]?.revision ?? null;
  // Only the reader's latest pick says why it could not be shown.
  const picks = useRef(0);
  const show = (revision: string, compareWith?: string) => {
    setError(null);
    const pick = (picks.current += 1);
    const fail = (message: string) => {
      if (pick === picks.current) setError(message);
    };
    const viewing = async () => {
      try {
        const shown = await versions.viewVersion(revision, { returnTo, compareWith });
        if (!shown.ok) fail(shown.error.message ?? shown.error.kind);
      } catch (error) {
        // A version that could not be read at all says so too, as one the host refused does.
        fail(error instanceof Error ? error.message : String(error));
      }
    };
    void viewing();
  };
  // Going back also stops a version still being read from showing later.
  const leave = () => {
    picks.current += 1;
    const back = versions.returnFromView();
    if (view) onReturn(back ?? returnTo);
  };
  const pickProps = useVersionPicks({ viewOnPick, current, view, show, leave });
  if (!capabilities.history)
    return <Banner className={props.className} description={labels.noHistory} />;
  return (
    <div className={props.className}>
      {capabilities.saveVersion ? <SaveVersion versions={versions} labels={labels} /> : null}
      {error ? <Banner tone="danger" description={error} onClose={() => setError(null)} /> : null}
      <RevisionList
        labels={labels}
        aria-label={labels.history}
        versions={toRows(list.groups, { labels, people })}
        currentKey={current}
        isLoading={list.status === 'loading'}
        error={list.status === 'failed' ? (list.error?.message ?? list.error?.kind) : undefined}
        onRetry={() => void versions.refreshVersions()}
        {...pickProps}
        rowActions={rowActionsOf(list.versions, { current, actions: props.versionActions })}
        onRename={
          capabilities.saveVersion
            ? (key, label) => orThrow(versions.renameVersion(String(key), label.trim() || null))
            : undefined
        }
        onRestore={
          capabilities.edit
            ? async (key) => {
                leave();
                await orThrow(versions.restoreVersion(String(key)));
              }
            : undefined
        }
      />
    </div>
  );
}

/**
 * The document editor's props while a version shows in place of the document (DOCE-VERSIONS-5.1):
 * its content, read-only, with the template it pins, compared with the older version if any.
 */
export function getHistoricalEditorProps<R>(
  versions: DocumentVersions<R>,
  { view, display }: { view: HistoricalView<R>; display?: VersionChangeDisplay | undefined },
): HistoricalEditorProps {
  return {
    comments: { documentId: versions.session.documentId, canComment: false },
    host: { comments: view.version.comments, identity: versions.identity },
    state: view.version.state,
    onStateChange: versions.updateView,
    template: view.version.template,
    templatePin: view.version.pin,
    isEditable: false,
    compare: view.previous ? { previous: view.previous.state.doc, display } : null,
  };
}

// What the banner says under its title: the template the version pins, and, comparing two
// versions, the settings they hold otherwise (DOCE-VERSIONS-1.14).
function bannerDescription<R>(view: HistoricalView<R>, labels: DocumentHistoryLabels) {
  const { version, previous } = view;
  const settings = previous
    ? compareVersionSettings(previous.state.doc, version.state.doc).flatMap(
        (change) => change.setting ?? [],
      )
    : [];
  const parts = [
    version.pin ? labels.pinnedTemplate(version.pin) : null,
    labels.changedSettings(settings),
  ].filter((part) => part !== null);
  return parts.length ? parts.join(' · ') : undefined;
}

/** Over a version shown in place of the document: what it is, its template, and the way back (DOCE-VERSIONS-5). */
export function DocumentHistoryBanner<R>(props: DocumentHistoryBannerProps<R>) {
  const { versions, onReturn } = props;
  const labels = { ...DEFAULT_HISTORY_LABELS, ...props.labels };
  const view = useSessionValue(versions.view);
  const timeFormat = useRevisionTimeFormat();
  if (!view) return null;
  const shown = view.version;
  const titleOf = (version: DocumentVersion) =>
    labels.versionTitle(version, revisionTime(version.savedAt, timeFormat));
  const title = titleOf(shown.version);
  return (
    <Banner
      className={props.className}
      tone="info"
      title={
        view.previous
          ? labels.comparing(titleOf(view.previous.version), title)
          : labels.viewing(title)
      }
      description={bannerDescription(view, labels)}
      actions={
        <Button
          onPress={() => {
            const back = versions.returnFromView();
            if (back !== null) onReturn(back);
          }}
        >
          {labels.returnToCurrent}
        </Button>
      }
    />
  );
}
