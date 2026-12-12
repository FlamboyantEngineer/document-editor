// A document session in React: `useDocumentSession` opens one for as long as the component shows
// it, and `DocumentSessionBoundary` shows a fallback until its document loads, then hands the
// editor its props.

import type { EditorState } from 'prosemirror-state';
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { HostError } from '../../host/adapters.js';
import type { EditorCapabilities } from '../../host/capabilities.js';
import type { TemplateFile, TemplatePin } from '../../model/format/template-format.js';
import {
  createDocumentSession,
  type DocumentSession,
  type DocumentSessionOptions,
  type SessionOptions,
  type SessionStateUpdate,
} from '../../session/document-session.js';
import type { SessionStatus } from '../../session/status.js';
import type { ValueStore } from '../../session/value-store.js';

/** The props a session gives the document editor, to spread onto `DocumentEditor`. */
export interface DocumentSessionEditorProps {
  state: EditorState;
  onStateChange: (update: SessionStateUpdate) => void;
  template: TemplateFile;
  /** The document's stored pin for exports and scripts, or null for the base template. */
  templatePin: TemplatePin | null;
  /** Whether the reader edits or suggests, rather than reads or only comments. */
  isEditable: boolean;
  /** Whether the reader's changes are suggestions. */
  isSuggesting: boolean;
  /** The reader, whom their suggestions are attributed to (DOCE-SESSION-1.6). */
  author: string | null;
  capabilities: EditorCapabilities;
  session: DocumentSession;
}

export interface DocumentSessionBoundaryProps {
  session: DocumentSession;
  /** Renders the editor with the session's props, once the document is loaded. */
  children: (props: DocumentSessionEditorProps) => ReactNode;
  /** Shown while the document loads. */
  fallback?: ReactNode;
  /** Shown when the document cannot load, with the host's reason. */
  renderError?: ((error: HostError | null) => ReactNode) | undefined;
}

/** A session store's value, rendering again whenever it changes. */
export function useSessionValue<T>(store: ValueStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/**
 * Opens a store session while the component is shown, and again whenever the host or document
 * id changes. Returns null while opening, including when switching documents (DOCE-SESSION-1.6).
 * The other options are read when a session opens.
 */
export function useDocumentSession(options: DocumentSessionOptions): DocumentSession | null {
  return useSession(options, createDocumentSession);
}

/** Own one session per host, document id and room field, with the factory fixed by the entry. */
export function useSession<T extends SessionOptions>(
  options: T,
  open: (options: T) => DocumentSession,
  fieldKey?: string,
): DocumentSession | null {
  const [opened, setOpened] = useState<{
    session: DocumentSession;
    host: SessionOptions['host'];
    fieldKey: string | undefined;
  } | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  }, [options]);
  const { host, documentId } = options;
  useEffect(() => {
    const session = open(latest.current);
    // The session is opened outside React, by this effect, and closes with it.

    setOpened({ session, host, fieldKey });
    return () => session.close();
  }, [host, documentId, fieldKey, open]);
  // During a switch the old session can still write to the previous field.
  if (!opened || opened.host !== host || opened.fieldKey !== fieldKey) return null;
  return opened.session.documentId === documentId ? opened.session : null;
}

/** Shows the editor a session's document once it loads, and a fallback until then. */
export function DocumentSessionBoundary(props: DocumentSessionBoundaryProps) {
  const { session, children } = props;
  const document = useSessionValue(session.document);
  const status: SessionStatus = useSessionValue(session.status);
  if (status.load === 'failed') return props.renderError?.(status.error) ?? null;
  if (!document) return props.fallback ?? null;
  return children({
    state: document.state,
    onStateChange: session.update,
    template: document.template,
    templatePin: document.pin,
    isEditable: document.editingMode === 'edit' || document.editingMode === 'suggest',
    isSuggesting: document.editingMode === 'suggest',
    author: session.author,
    capabilities: document.capabilities,
    session,
  });
}
